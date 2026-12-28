import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import zhCnLocale from '@fullcalendar/core/locales/zh-cn'
import type {
  CalendarApi,
  DatesSetArg,
  EventClickArg,
  EventInput,
  EventMountArg,
} from '@fullcalendar/core'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  PageState,
  Skeleton,
} from '@cqu-moe/ui'
import { Clock, FlaskConical, MapPin, User } from 'lucide-react'
import api from '@/api'
import type { CalendarData, FormattedEvent } from '@/types/api'
import { apiErrorCode, parseApiError } from '@/utils/error'
import { getSemesterWeek } from '@/utils/calendarWeek'
import { captureScheduleEvent } from '@/lib/posthog'
import '@/assets/fullcalendar-theme.css'
import './calendar.css'
import { CalendarSkeleton } from '@/components/LoadingSkeletons'
import { WeekCourseRow, type ColoredWeekCourse } from '@/components/WeekCourseRow'

// 课程配色只用设计 token（check:design 禁止硬编码颜色），按首次出现顺序循环分配。
const COURSE_COLORS = [
  'var(--link)',
  'var(--success)',
  'var(--warning)',
  'var(--primary)',
  'var(--destructive)',
] as const

interface SelectedEvent {
  title: string
  extendedProps: Record<string, string>
  start: Date | null
  end: Date | null
}

interface CalendarError {
  state: 'error' | 'forbidden' | 'not-found'
  message: string
}

const CALENDAR_PLUGINS = [dayGridPlugin, timeGridPlugin]
const CALENDAR_HEADER_TOOLBAR = {
  left: 'prev,next today',
  center: 'title',
  right: 'timeGridDay,timeGridWeek,dayGridMonth',
} as const
const CALENDAR_BUTTON_TEXT = { today: '今天', day: '日', week: '周', month: '月' } as const
const CALENDAR_BUTTON_HINTS = {
  prev: '上一页',
  next: '下一页',
  today: '回到今天',
  day: '切换到日视图',
  week: '切换到周视图',
  month: '切换到月视图',
} as const
const CALENDAR_SLOT_LABEL_FORMAT = { hour: '2-digit', minute: '2-digit', hour12: false } as const
const CALENDAR_EVENT_TIME_FORMAT = { hour: '2-digit', minute: '2-digit', hour12: false } as const
const CALENDAR_TIME_ZONE = 'Asia/Chongqing'
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000
const eventDateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})
const eventDayFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'UTC',
})
const eventTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
})

function toCalendarEvent(event: FormattedEvent, color: string): EventInput {
  return {
    title: event.name,
    start: event.start_time,
    end: event.end_time,
    extendedProps: {
      location: event.location,
      instructor: event.instructor ?? '',
      type: event.type,
      color,
      experimentName: event.experiment_name ?? '',
    },
  }
}

function formatEventTime(event: SelectedEvent | null): string {
  if (!event?.start) return ''
  const start = eventDateTimeFormatter.format(event.start)
  if (!event.end) return start
  if (eventDayFormatter.format(event.start) === eventDayFormatter.format(event.end)) {
    return `${start} - ${eventTimeFormatter.format(event.end)}`
  }
  return `${start} - ${eventDateTimeFormatter.format(event.end)}`
}

export default function Calendar({ initial }: { initial?: Promise<CalendarData> }) {
  const { token = '' } = useParams()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<CalendarError | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [semester, setSemester] = useState('')
  const [semesterStart, setSemesterStart] = useState('')
  const [events, setEvents] = useState<EventInput[]>([])
  const [weekCourses, setWeekCourses] = useState<ColoredWeekCourse[]>([])
  const [isTimeGrid, setIsTimeGrid] = useState(true)
  const [currentWeek, setCurrentWeek] = useState<number | null>(null)
  const [showDetail, setShowDetail] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<SelectedEvent | null>(null)
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => window.matchMedia('(max-width: 767px)').matches,
  )

  const semesterStartRef = useRef('')
  semesterStartRef.current = semesterStart
  const courseColors = useRef(new Map<string, string>())
  const calendarApiRef = useRef<CalendarApi | null>(null)
  const activeEventElRef = useRef<HTMLElement | null>(null)
  const calendarContainerRef = useRef<HTMLDivElement | null>(null)
  const refreshAnimationRef = useRef<Animation | null>(null)

  function getCourseColor(name: string): string {
    const existing = courseColors.current.get(name)
    if (existing) return existing
    const color = COURSE_COLORS[courseColors.current.size % COURSE_COLORS.length]
    courseColors.current.set(name, color)
    return color
  }

  const retry = useCallback(() => setReloadNonce((nonce) => nonce + 1), [])

  useEffect(() => {
    let cancelled = false
    let pending = false
    let lastRequestAt = 0
    let currentContent = ''
    let refreshTimer: ReturnType<typeof setTimeout> | undefined
    setLoading(true)
    setError(null)

    function checkForUpdates() {
      clearTimeout(refreshTimer)
      if (cancelled || pending || document.visibilityState !== 'visible' || !navigator.onLine) return
      const remaining = REFRESH_INTERVAL_MS - (Date.now() - lastRequestAt)
      if (remaining > 0) refreshTimer = setTimeout(checkForUpdates, remaining)
      else void load(true)
    }

    async function load(background = false) {
      pending = true
      lastRequestAt = Date.now()
      try {
        const data = await (!background && reloadNonce === 0 && initial ? initial : api.getViewData(token))
        if (cancelled) return
        // generated_at changes on every response, even when the schedule is identical.
        const content = JSON.stringify([data.semester, data.semester_start, data.events, data.week_courses])
        if (content !== currentContent) {
          if (currentContent && document.visibilityState === 'visible' &&
            !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            refreshAnimationRef.current = calendarContainerRef.current?.animate?.(
              [{ opacity: 1 }, { opacity: 0 }],
              { duration: 100, easing: 'ease-out', fill: 'forwards' },
            ) ?? null
            await refreshAnimationRef.current?.finished.catch(() => {})
            if (cancelled) return
          }
          currentContent = content
          setSemester(data.semester)
          setSemesterStart(data.semester_start ?? '')
          semesterStartRef.current = data.semester_start ?? ''
          if (calendarApiRef.current) {
            setCurrentWeek(getSemesterWeek(calendarApiRef.current.getDate(), semesterStartRef.current))
          }
          setEvents(
            data.events.map((event) =>
              toCalendarEvent(
                event,
                event.type === 'exam' ? 'var(--destructive)' : getCourseColor(event.name),
              ),
            ),
          )
          setWeekCourses((data.week_courses ?? []).map(course => ({
            ...course, color: getCourseColor(course.name),
          })))
        }
        setError(null)
        captureScheduleEvent('schedule_action_finished', {
          actor_type: 'user',
          trigger: background ? 'automatic' : 'user',
          operation: 'view_calendar',
          outcome: 'success',
          format: 'web',
        })
      } catch (cause) {
        if (cancelled) return
        const code = apiErrorCode(cause)
        const status = (cause as { response?: { status?: number } })?.response?.status
        if (code === 'FORMAT_NOT_ALLOWED' || code === 'NOT_FOUND' || status === 403 || status === 404) {
          currentContent = ''
          setEvents([])
          setWeekCourses([])
          setShowDetail(false)
          setSelectedEvent(null)
        }
        if (code === 'FORMAT_NOT_ALLOWED') {
          setError({ state: 'forbidden', message: '请联系分享者，获取允许网页查看的链接。' })
        } else if (status === 403) {
          setError({ state: 'forbidden', message: '没有权限查看该课表' })
        } else if (
          code === 'NOT_FOUND' ||
          status === 404
        ) {
          setError({ state: 'not-found', message: '请检查链接是否完整，或向分享者索取新链接。' })
        } else if (!background || !currentContent) {
          setError({ state: 'error', message: parseApiError(cause, '请检查网络连接后重试。') })
        }
        captureScheduleEvent('schedule_action_finished', {
          actor_type: 'user',
          trigger: background ? 'automatic' : 'user',
          operation: 'view_calendar',
          outcome: 'failure',
          format: 'web',
          ...(code ? { error_code: code } : {}),
        })
      } finally {
        pending = false
        if (!cancelled) {
          setLoading(false)
          checkForUpdates()
        }
      }
    }

    void load()
    document.addEventListener('visibilitychange', checkForUpdates)
    window.addEventListener('pageshow', checkForUpdates)
    window.addEventListener('online', checkForUpdates)
    return () => {
      cancelled = true
      clearTimeout(refreshTimer)
      document.removeEventListener('visibilitychange', checkForUpdates)
      window.removeEventListener('pageshow', checkForUpdates)
      window.removeEventListener('online', checkForUpdates)
      refreshAnimationRef.current?.cancel()
      refreshAnimationRef.current = null
    }
  }, [token, reloadNonce, initial])

  useLayoutEffect(() => {
    if (!refreshAnimationRef.current) return
    refreshAnimationRef.current.cancel()
    refreshAnimationRef.current = null
    if (document.visibilityState === 'visible' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      calendarContainerRef.current?.animate?.(
        [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' },
      )
    }
  }, [events])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const syncViewport = () => setIsMobileViewport(query.matches)
    query.addEventListener('change', syncViewport)
    return () => query.removeEventListener('change', syncViewport)
  }, [])

  useEffect(() => {
    calendarApiRef.current?.changeView(isMobileViewport ? 'timeGridDay' : 'timeGridWeek')
  }, [isMobileViewport])

  const handleEventMount = useCallback((info: EventMountArg) => {
    const { el } = info
    const color = info.event.extendedProps.color as string
    const type = info.event.extendedProps.type as string
    const location = info.event.extendedProps.location as string
    el.style.setProperty('--event-color', color)
    el.setAttribute('role', 'button')
    if (type === 'exam') el.setAttribute('data-event-type', 'exam')
    // 仅在 timegrid（日/周视图）事件标题下附加地点。
    const isTimegrid = el.closest('.fc-timegrid') !== null
    const mainEl = el.querySelector('.fc-event-title')
    if (isTimegrid && mainEl && location) {
      const locDiv = document.createElement('div')
      locDiv.className = 'cal-event-location'
      locDiv.textContent = location
      mainEl.after(locDiv)
    }
  }, [])

  const handleDatesSet = useCallback((arg: DatesSetArg) => {
    setIsTimeGrid(arg.view.type === 'timeGridWeek' || arg.view.type === 'timeGridDay')
    setCurrentWeek(getSemesterWeek(arg.view.calendar.getDate(), semesterStartRef.current))
  }, [])

  const handleEventClick = useCallback((info: EventClickArg) => {
    activeEventElRef.current = info.el
    setSelectedEvent({
      title: info.event.title,
      extendedProps: info.event.extendedProps as Record<string, string>,
      start: info.event.start,
      end: info.event.end,
    })
    setShowDetail(true)
  }, [])

  const handleDialogCloseAutoFocus = useCallback((event: Event) => {
    event.preventDefault()
    activeEventElRef.current?.focus()
    activeEventElRef.current = null
  }, [])

  const initialView = isMobileViewport ? 'timeGridDay' : 'timeGridWeek'
  const calendar = useMemo(
    () => (
      <FullCalendar
        ref={(instance) => {
          calendarApiRef.current = instance?.getApi() ?? null
        }}
        plugins={CALENDAR_PLUGINS}
        initialView={initialView}
        locale={zhCnLocale}
        timeZone={CALENDAR_TIME_ZONE}
        firstDay={1}
        slotMinTime="08:00:00"
        slotMaxTime="22:00:00"
        slotLabelFormat={CALENDAR_SLOT_LABEL_FORMAT}
        eventTimeFormat={CALENDAR_EVENT_TIME_FORMAT}
        allDaySlot={false}
        nowIndicator
        headerToolbar={CALENDAR_HEADER_TOOLBAR}
        buttonText={CALENDAR_BUTTON_TEXT}
        buttonHints={CALENDAR_BUTTON_HINTS}
        events={events}
        weekNumbers
        weekNumberContent={(arg) => {
          const week = getSemesterWeek(arg.date, semesterStartRef.current)
          return week !== null ? `W${week}` : ''
        }}
        datesSet={handleDatesSet}
        eventClick={handleEventClick}
        eventDidMount={handleEventMount}
        eventInteractive
        height="auto"
      />
    ),
    [
      events,
      handleDatesSet,
      handleEventClick,
      handleEventMount,
      initialView,
    ],
  )

  const teachingWeekLabel = currentWeek !== null
    ? `第${currentWeek}教学周`
    : semesterStart ? '所选日期不在教学周内' : ''
  const pageDescription = [semester, teachingWeekLabel].filter(Boolean).join(' · ')
  const errorTitle = error?.state === 'not-found'
    ? '链接不存在或已失效'
    : error?.state === 'forbidden' ? '无法查看该课表' : '课表加载失败'

  return (
    <>
      <header className="cal-heading">
        <h1>课表日历</h1>
        {loading ? <Skeleton className="loading-line w-48" aria-hidden="true" /> : !error && pageDescription && <p>{pageDescription}</p>}
      </header>
      {loading ? (
        <CalendarSkeleton />
      ) : error ? (
        <PageState
          state={error.state}
          title={errorTitle}
          description={error.message}
          action={
            error.state === 'error' ? (
              <Button onClick={retry}>重试加载</Button>
            ) : (
              <Button asChild variant="outline">
                <Link to="/">返回首页</Link>
              </Button>
            )
          }
        />
      ) : (
        <div className="cal-calendar" ref={calendarContainerRef}>
          {events.length === 0 && weekCourses.length === 0 && (
            <div className="cal-empty">
              <PageState
                state="empty"
                title="这份课表暂无日程"
                description="如果学校已公布安排，请在「我的订阅」中同步课表，或联系分享者更新。"
              />
            </div>
          )}
          {calendar}
          {isTimeGrid && currentWeek !== null && weekCourses.length > 0 && (
            <WeekCourseRow week={currentWeek} courses={weekCourses} />
          )}
        </div>
      )}

      <Dialog open={showDetail} onOpenChange={setShowDetail}>
        <DialogContent onCloseAutoFocus={handleDialogCloseAutoFocus}>
          <DialogHeader>
            <DialogTitle>{selectedEvent?.title}</DialogTitle>
            <DialogDescription className="sr-only">日程详情</DialogDescription>
          </DialogHeader>
          <div className="cal-detail">
            {selectedEvent?.extendedProps.instructor && (
              <p className="cal-detail-row">
                <User aria-hidden /><span className="sr-only">教师</span>
                <span>{selectedEvent.extendedProps.instructor}</span>
              </p>
            )}
            {selectedEvent?.extendedProps.location && (
              <p className="cal-detail-row">
                <MapPin aria-hidden /><span className="sr-only">地点</span>
                <span>{selectedEvent.extendedProps.location}</span>
              </p>
            )}
            {selectedEvent?.extendedProps.experimentName && (
              <p className="cal-detail-row">
                <FlaskConical aria-hidden /><span className="sr-only">实验</span>
                <span>{selectedEvent.extendedProps.experimentName}</span>
              </p>
            )}
            <p className="cal-detail-row">
              <Clock aria-hidden /><span className="sr-only">时间</span>
              <span>{formatEventTime(selectedEvent)}</span>
            </p>
            <span
              className={
                selectedEvent?.extendedProps.type === 'exam'
                  ? 'cal-badge cal-badge-exam'
                  : 'cal-badge cal-badge-course'
              }
            >
              {selectedEvent?.extendedProps.type === 'exam' ? '考试' : '课程'}
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
