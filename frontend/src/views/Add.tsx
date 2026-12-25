import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import {
  ActionButton,
  Alert,
  AlertDescription,
  Button,
  Input,
  Label,
  PageHeader,
  PageState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@cqu-moe/ui'
import { Check, Search } from 'lucide-react'
import api from '@/api'
import DepartmentTreeSelect from '@/components/DepartmentTreeSelect'
import { AddContentSkeleton, ExternalFormSkeleton, LoadingRegion, SearchResultsSkeleton } from '@/components/LoadingSkeletons'
import { AUTH_BASE_URL, authCquBindUrl } from '@/config/auth'
import { useButtonFeedback } from '@/hooks/useButtonFeedback'
import { usePersonalSetup } from '@/hooks/usePersonalSetup'
import { useSubscriptions } from '@/hooks/useSubscriptions'
import { SOURCE_TYPE_LABELS } from '@/lib/sourceLabels'
import { useSession } from '@/providers/app'
import type { DepartmentNode, SearchResult, ExternalSourceType, ExternalAvailability, ExternalSession } from '@/types/api'
import { apiErrorCode, parseApiError } from '@/utils/error'
import { EXTERNAL_SOURCE_TYPE_LIST } from '../../../shared/subscription'
import './add.css'

interface SearchRequest {
  sourceType: ExternalSourceType
  keyword: string
  departmentId: string
  grade: string
}

const SEARCH_PLACEHOLDERS: Record<ExternalSourceType, string> = {
  instructor: '输入教师姓名或工号',
  room: '输入教室编号',
  laboratory: '输入实验室名称',
  course: '输入课程名称或代码',
  admin_class: '输入班级名称关键词',
}

export default function Add() {
  const location = useLocation()
  const navigate = useNavigate()
  const reselectId = new URLSearchParams(location.search).get('reselect')
  const reselectMode = reselectId !== null
  const session = useSession()
  const subs = useSubscriptions()
  const setup = usePersonalSetup()
  const subscribeFeedback = useButtonFeedback()

  const [sessionLoading, setSessionLoading] = useState(true)
  const [availability, setAvailability] = useState<ExternalAvailability>({ search_types: [], create_types: [] })
  const [configStatus, setConfigStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [currentTerm, setCurrentTerm] = useState<ExternalSession | null>(null)
  const [departmentTerm, setDepartmentTerm] = useState<ExternalSession | null>(null)
  const [truncated, setTruncated] = useState(false)
  const [selectedCourse, setSelectedCourse] = useState<SearchResult | null>(null)
  const catalogToken = useRef<string | null>(null)
  const keywordInput = useRef<HTMLInputElement>(null)
  const teachingClassHeading = useRef<HTMLHeadingElement>(null)
  const teachingClassResults = useRef<HTMLUListElement>(null)
  const searchRetryButton = useRef<HTMLButtonElement>(null)
  const [selectionToken, setSelectionToken] = useState<string | null>(null)
  const [sourceType, setSourceType] = useState<ExternalSourceType>(reselectMode ? 'course' : 'instructor')
  const [keyword, setKeyword] = useState('')
  const [selectedDepartment, setSelectedDepartment] = useState('')
  const [selectedGrade, setSelectedGrade] = useState('all')
  const [departments, setDepartments] = useState<DepartmentNode[]>([])
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [needsRepair, setNeedsRepair] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [sessionError, setSessionError] = useState(false)
  const [subscriptionsLoaded, setSubscriptionsLoaded] = useState(false)
  const [activeSubmission, setActiveSubmission] = useState<string | null>(null)
  const submitting = activeSubmission !== null
  const submittingRef = useRef(false)
  const [searchScheduled, setSearchScheduled] = useState(false)
  const [subsStatus, setSubsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [departmentsLoading, setDepartmentsLoading] = useState(false)
  const [departmentsError, setDepartmentsError] = useState(false)
  const [schoolLookupActive, setSchoolLookupActive] = useState(false)
  const [departmentsSchoolLookup, setDepartmentsSchoolLookup] = useState(false)

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchSeq = useRef(0)
  const lastSearchRef = useRef<SearchRequest | null>(null)
  const searchAbortRef = useRef<AbortController | null>(null)
  const departmentsAbortRef = useRef<AbortController | null>(null)
  useLayoutEffect(() => {
    if (!selectedCourse) return
    const resultAction = teachingClassResults.current?.querySelector<HTMLButtonElement>(
      'button:not(:disabled):not([aria-disabled="true"])',
    )
    const target = searching || !searched
      ? teachingClassHeading.current
      : errorMessage
        ? searchRetryButton.current
        : resultAction
    const focusTarget = target ?? teachingClassHeading.current
    focusTarget?.focus()
  }, [selectedCourse, searching, searched, errorMessage, searchResults])

  const { reloadSession } = session
  const { load: loadSubscriptions } = subs
  const { begin: beginPersonalSetup } = setup
  const setupRequested = new URLSearchParams(location.search).get('setup') === '1' && !reselectMode

  const loadSubscriptionList = useCallback(
    async (noCache = false) => {
      setSubsStatus('loading')
      try {
        await loadSubscriptions(noCache)
        setSubscriptionsLoaded(true)
        setSubsStatus('ready')
      } catch {
        setSubsStatus('error')
      }
    },
    [loadSubscriptions],
  )

  const loadExternalConfig = useCallback(async () => {
    setConfigStatus('loading')
    try {
      const config = await api.getMe()
      const supported = EXTERNAL_SOURCE_TYPE_LIST
      const search_types = supported.filter(type => config.external?.search_types?.includes(type))
      const create_types = search_types.filter(type => config.external?.create_types?.includes(type))
      setAvailability({ search_types, create_types })
      if (reselectMode) setSourceType('course')
      else if (search_types[0]) setSourceType(search_types[0])
      setConfigStatus('ready')
    } catch { setConfigStatus('error') }
  }, [reselectMode])

  useEffect(() => { void loadExternalConfig() }, [loadExternalConfig])

  useEffect(() => {
    let active = true
    reloadSession()
      .catch(() => {
        if (active) setSessionError(true)
      })
      .finally(() => {
        if (active) setSessionLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadSession])

  useEffect(() => {
    if (!reselectMode) void beginPersonalSetup()
  }, [beginPersonalSetup, reselectMode])

  useEffect(() => {
    // A failed personal setup must not block external subscriptions.
    if (setupRequested && !setup.error) return
    void loadSubscriptionList()
  }, [setupRequested, setup.error, loadSubscriptionList])

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      searchAbortRef.current?.abort()
      departmentsAbortRef.current?.abort()
    },
    [],
  )

  const currentUrl = window.location.origin + location.pathname + location.search + location.hash
  const bindHref = authCquBindUrl(currentUrl)
  const repairBindHref = authCquBindUrl(currentUrl, { repair: true })

  const gradeOptions = useMemo(() => {
    const currentYear = new Date().getFullYear()
    return Array.from({ length: 5 }, (_, index) => String(currentYear - index))
  }, [])

  async function retrySession() {
    setSessionLoading(true)
    setSessionError(false)
    try {
      await reloadSession()
      if (setupRequested) await beginPersonalSetup()
    } catch {
      setSessionError(true)
    } finally {
      setSessionLoading(false)
    }
  }

  function isExternalSubscribed(sourceId: string): boolean {
    return subs.subscriptions.some(
      (s) => s.source_version === 1 && s.source_id === sourceId && s.source_type === sourceType,
    )
  }

  function clearError() {
    setErrorMessage('')
    setNeedsRepair(false)
    setSubmitError('')
  }

  function clearPendingSearch() {
    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
      debounceRef.current = null
    }
    setSearchScheduled(false)
  }

  function startSearchRequest() {
    searchAbortRef.current?.abort()
    const controller = new AbortController()
    searchAbortRef.current = controller
    return controller
  }

  const loadDepartments = useCallback(async () => {
    const controller = new AbortController()
    departmentsAbortRef.current?.abort()
    departmentsAbortRef.current = controller
    setDepartmentsLoading(true)
    setDepartmentsError(false)
    setDepartmentsSchoolLookup(false)
    try {
      const data = await api.getDepartments({
        signal: controller.signal,
        onSchoolLookup: () => {
          if (departmentsAbortRef.current === controller && !controller.signal.aborted) {
            setDepartmentsSchoolLookup(true)
          }
        },
      })
      if (controller.signal.aborted) return
      setDepartments(data.departments)
      setDepartmentTerm(data.session ?? null)
    } catch {
      if (controller.signal.aborted) return
      setDepartmentsError(true)
    } finally {
      if (departmentsAbortRef.current === controller) setDepartmentsSchoolLookup(false)
      if (departmentsAbortRef.current === controller && !controller.signal.aborted) {
        setDepartmentsLoading(false)
      }
    }
  }, [])

  const canSearchExternal = session.can('external') && session.cquBindStatus === 'active'
  useEffect(() => {
    if (!sessionLoading && canSearchExternal && availability.search_types.includes('admin_class') && sourceType === 'admin_class') {
      void loadDepartments()
    }
    return () => {
      departmentsAbortRef.current?.abort()
      setDepartmentsSchoolLookup(false)
    }
  }, [sessionLoading, canSearchExternal, availability, sourceType, loadDepartments])

  function handleTypeChange(next: string) {
    if (submittingRef.current) return
    const type = next as ExternalSourceType
    clearSearch()
    setSourceType(type)
  }

  function handleSearchAccessDenial(error: unknown): boolean {
    const status = (error as { response?: { status?: number } } | null)?.response?.status
    const code = apiErrorCode(error)
    const denied = status === 401 || status === 403 || (code !== undefined && [
      'FEATURE_NOT_ENABLED', 'FORBIDDEN', 'UNAUTHORIZED', 'PERMISSION_DENIED',
      'EXTERNAL_TARGET_FORBIDDEN', 'PAGE_PERMISSION_DENIED', 'SOURCE_FORBIDDEN', 'SEARCH_FORBIDDEN',
    ].includes(code))
    if (!denied) return false
    setSearchResults([])
    setSelectionToken(null)
    setSelectedCourse(null)
    catalogToken.current = null
    setErrorMessage('当前账号无权查询外部课表，请联系管理员确认访问权限，或重新登录后重试。')
    return true
  }

  async function runSearch(request: SearchRequest) {
    if (submittingRef.current) return
    clearPendingSearch()
    setSelectionToken(null)
    setSelectedCourse(null)
    catalogToken.current = null
    const seq = ++searchSeq.current
    lastSearchRef.current = request
    setSearching(true)
    setSearched(false)
    setTruncated(false)
    setSchoolLookupActive(false)
    clearError()
    const controller = startSearchRequest()
    try {
      const data = await api.searchExternal({
        source_type: request.sourceType,
        keyword: request.keyword,
        department_id:
          request.sourceType === 'admin_class' && request.departmentId
            ? request.departmentId
            : undefined,
        grade:
          request.sourceType === 'admin_class' && request.grade !== 'all'
            ? request.grade
            : undefined,
      }, {
        signal: controller.signal,
        onSchoolLookup: () => {
          if (seq === searchSeq.current && !controller.signal.aborted) setSchoolLookupActive(true)
        },
      })
      if (seq !== searchSeq.current) return
      setSearchResults(data.results)
      setSelectionToken(data.selection_token ?? null)
      setCurrentTerm(data.session ?? null)
      setTruncated(data.truncated === true)
    } catch (err: unknown) {
      if (seq !== searchSeq.current || controller.signal.aborted) return
      if (handleSearchAccessDenial(err)) return
      const code = apiErrorCode(err)
      if (code === 'CQU_SESSION_INACTIVE') {
        setErrorMessage('重庆大学统一认证登录状态已失效。')
        setNeedsRepair(true)
      } else {
        setErrorMessage(parseApiError(err, '搜索失败'))
      }
    } finally {
      if (seq !== searchSeq.current) return
      setSearching(false)
      setSearched(true)
      setSchoolLookupActive(false)
    }
  }

  function invalidateSearch(preserveResults = false) {
    searchSeq.current += 1
    clearPendingSearch()
    searchAbortRef.current?.abort()
    searchAbortRef.current = null
    setSearching(false)
    setSelectionToken(null)
    setSelectedCourse(null)
    catalogToken.current = null
    if (!preserveResults) setSearchResults([])
    setSearched(false)
    setTruncated(false)
    setSchoolLookupActive(false)
  }

  function retrySearch() {
    if (selectedCourse && catalogToken.current) { void selectCourse(selectedCourse, catalogToken.current); return }
    if (lastSearchRef.current) void runSearch(lastSearchRef.current)
  }

  function onKeywordChange(value: string) {
    if (submittingRef.current) return
    const request: SearchRequest = {
      sourceType,
      keyword: value,
      departmentId: selectedDepartment,
      grade: selectedGrade,
    }

    setKeyword(value)
    const validQuery = sourceType === 'admin_class' || value.trim().length >= 2
    invalidateSearch(validQuery && !selectedCourse)
    clearError()
    if (sourceType !== 'admin_class' && value.trim().length < 2) {
      setSearchResults([])
      setSearched(false)
      return
    }
    setSearchScheduled(true)
    debounceRef.current = setTimeout(() => {
      void runSearch(request)
    }, 300)
  }

  function clearSearch() {
    invalidateSearch()
    clearError()
    setKeyword('')
    setSelectedGrade('all')
    setSelectedDepartment('')
    setCurrentTerm(null)
  }

  function handleDepartmentChange(deptId: string) {
    if (submittingRef.current) return
    setSelectedDepartment(deptId)
    clearPendingSearch()
    void runSearch({
      sourceType: 'admin_class',
      keyword,
      departmentId: deptId,
      grade: selectedGrade,
    })
  }

  function handleGradeChange(grade: string) {
    if (submittingRef.current) return
    setSelectedGrade(grade)
    clearPendingSearch()
    void runSearch({
      sourceType: 'admin_class',
      keyword,
      departmentId: selectedDepartment,
      grade,
    })
  }

  async function selectCourse(item: SearchResult, token = selectionToken) {
    if (!token || submittingRef.current) return
    const seq = ++searchSeq.current
    clearPendingSearch()
    catalogToken.current = token
    setSelectedCourse(item)
    setSelectionToken(null)
    if (selectedCourse?.id !== item.id) setSearchResults([])
    setSearching(true)
    setSearched(false)
    setSchoolLookupActive(false)
    clearError()
    const controller = startSearchRequest()
    try {
      const data = await api.searchTeachingClasses(item.id, token, {
        signal: controller.signal,
        onSchoolLookup: () => {
          if (seq === searchSeq.current && !controller.signal.aborted) setSchoolLookupActive(true)
        },
      })
      if (seq !== searchSeq.current) return
      setSearchResults(data.results)
      setSelectionToken(data.selection_token)
      setCurrentTerm(data.session)
      setTruncated(data.truncated)
    } catch (error) {
      if (seq !== searchSeq.current || controller.signal.aborted) return
      if (handleSearchAccessDenial(error)) return
      setErrorMessage(parseApiError(error, '教学班查询失败，请重试或重新选择课程'))
    } finally {
      if (seq === searchSeq.current) {
        setSearching(false)
        setSearched(true)
        setSchoolLookupActive(false)
      }
    }
  }

  function chooseAnotherCourse() {
    if (submittingRef.current) return
    invalidateSearch()
    setSearched(false)
    clearError()
    requestAnimationFrame(() => keywordInput.current?.focus())
  }

  async function handleExternalSubscribe(item: SearchResult) {
    if (!selectionToken || !currentTerm || searchPending || submittingRef.current || subscriptionsUnavailable || !creationAvailable || (!reselectMode && subs.atLimit)) return
    submittingRef.current = true
    setActiveSubmission(item.id)
    clearError()
    try {
      await subscribeFeedback.run(async () => {
        const body = {
          sourceType, sourceId: item.id, sourceName: item.name,
          selectionToken, sessionId: currentTerm.id,
        }
        if (reselectMode) {
          if (!reselectId || !canReselect) return
          const result = await api.reselectTeachingClass(reselectId, body)
          toast.success('已提交重选，正在重新同步；同步成功后原链接恢复可用')
          navigate('/dashboard', { state: { reselection: { id: reselectId, runId: result.run_id } } })
        } else {
          await api.createSubscription(body)
          toast.success(`已订阅「${item.name}」`)
          await loadSubscriptionList(true)
        }
      }, item.id)
    } catch (err: unknown) {
      const message = parseApiError(err, reselectMode ? '重选提交失败，请重试' : '订阅失败')
      setSubmitError(message)
    } finally {
      submittingRef.current = false
      setActiveSubmission(null)
    }
  }

  const reselectSubscription = subs.subscriptions.find(sub => sub.id === reselectId)
  const reselectPending = reselectSubscription?.sync_status === 'queued' || reselectSubscription?.sync_status === 'running'
  const canReselect = Boolean(reselectSubscription && reselectSubscription.user_id === session.user?.id
    && reselectSubscription.source_version === 1 && reselectSubscription.source_type === 'course'
    && !reselectSubscription.is_personal && !reselectPending
    && (reselectSubscription.external_state === 'expired'
      || (reselectSubscription.external_state === 'reselecting' && reselectSubscription.sync_status === 'error')))
  const busy = (!reselectMode && setup.preparing) || sessionLoading
  const externalUnavailable = reselectMode ? !availability.search_types.includes('course') : availability.search_types.length === 0
  const externalLocked = !session.can('external')
  const creationAvailable = reselectMode || availability.create_types.includes(sourceType)
  const displayedTerm = currentTerm ?? (sourceType === 'admin_class' ? departmentTerm : null)
  const searchPending = searching || searchScheduled
  const subscriptionsUnavailable = subsStatus !== 'ready' || (setupRequested && !setup.error)
  const selectionHelp = searchPending ? 'external-lookup-status'
    : errorMessage ? 'external-search-error'
    : searched && (!selectionToken || !currentTerm) ? 'external-selection-help'
    : undefined

  function personalStatus() {
    if (reselectMode || busy || sessionError || !subscriptionsLoaded) return {}
    if (session.cquBindStatus === 'deleting') {
      return {
        description: setup.error ? undefined : '统一认证账号正在解绑，完成前无法同步个人课表。',
        action: <a href={`${AUTH_BASE_URL}/settings/cqu`}>认证中心查看解绑进度</a>,
      }
    }
    if (setup.error) return {}
    if (!session.can('sync')) return { description: '个人课表需要日历同步权限，请联系管理员开通。' }
    if (session.isCquUnbound) {
      return {
        description: '尚未绑定重庆大学统一认证账号。',
        action: <a href={bindHref}>绑定重庆大学统一认证账号</a>,
      }
    }
    const personalSubs = subs.subscriptions.filter(sub => sub.is_personal)
    if (personalSubs.some(sub => sub.sync_status === 'error')) return { description: '个人课表同步失败，请到「我的订阅」查看原因。' }
    if (personalSubs.some(sub => sub.sync_status === 'queued' || sub.sync_status === 'running')) return { description: '个人课表正在同步。' }
    if (personalSubs.length) return { description: '个人课表由系统自动提供，无需手动添加。' }
    if (!session.isCquBound) {
      return { description: '暂时无法确认统一认证绑定状态。', action: <a href={bindHref}>检查账号绑定</a> }
    }
    return { description: '个人课表暂未就绪。', action: <Link to="/add?setup=1">重新准备课表</Link> }
  }

  const personal = personalStatus()
  return (
    <>
      <PageHeader
        title={reselectMode ? '重新选择教学班' : '添加新订阅'}
        description={reselectMode ? '原订阅和全部链接地址保持不变。新教学班同步成功前，公共链接保持停用。' : personal.description}
        actions={
          <>
            {personal.action && <Button asChild variant="outline" size="sm">{personal.action}</Button>}
            <Button asChild variant="outline" size="sm">
              <Link to="/dashboard">查看我的订阅</Link>
            </Button>
          </>
        }
      />
      {!reselectMode && setup.error && !sessionError && (
        <Alert variant="destructive">
          <AlertDescription className="add-error-row">
            <span>{setup.error}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void setup.begin()}>重试</Button>
          </AlertDescription>
        </Alert>
      )}
      {busy ? (
        <AddContentSkeleton reselect={reselectMode} />
      ) : sessionError ? (
        <PageState
          state="error"
          title="暂时无法确认登录状态"
          description="请检查网络连接后重试。"
          action={
            <Button type="button" variant="outline" onClick={() => void retrySession()}>
              重试
            </Button>
          }
        />
      ) : !subscriptionsLoaded && (subsStatus === 'loading' || subsStatus === 'idle') ? (
        <AddContentSkeleton reselect={reselectMode} />
      ) : !subscriptionsLoaded && subsStatus === 'error' ? (
        <PageState
          state="error"
          title="订阅状态加载失败"
          description="暂时无法确认哪些内容已订阅。为避免重复添加，请重试加载。"
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadSubscriptionList(true)}
            >
              重试
            </Button>
          }
        />
      ) : reselectMode && !canReselect ? (
        <PageState state="error" title={reselectPending ? '教学班正在重新同步' : '无法重选此订阅'}
          description={reselectPending ? '请等待本次同步完成后再操作；公共链接保持停用。' : '仅支持本人已过期或重选失败的教学班订阅，请返回我的订阅确认状态。'} />
      ) : (
        <div aria-busy={subsStatus === 'loading'}>
          {subscriptionsLoaded && subsStatus === 'loading' && <span className="sr-only" role="status">正在刷新订阅状态</span>}
          {subscriptionsLoaded && subsStatus === 'error' && <Alert variant="destructive">
            <AlertDescription className="add-error-row">
              <span>订阅状态加载失败</span>
              <Button type="button" variant="outline" aria-label="重试加载订阅状态" onClick={() => void loadSubscriptionList(true)}>重试</Button>
            </AlertDescription>
          </Alert>}

          <section className="add-section" aria-labelledby="external-heading">
            <h2 id="external-heading" className="add-section-title">外部订阅</h2>
            {configStatus === 'loading' ? (
              <ExternalFormSkeleton reselect={reselectMode} />
            ) : configStatus === 'error' ? (
              <Alert variant="destructive"><AlertDescription>
                无法确认外部订阅可用性。
                <Button variant="outline" onClick={() => void loadExternalConfig()}>重试加载</Button>
              </AlertDescription></Alert>
            ) : externalUnavailable ? (
              <div className="add-hint-box">
                暂时无法搜索教师、教室等课表，请稍后再试。
              </div>
            ) : externalLocked ? (
              <div className="add-hint-box">
                当前账号尚未开通外部订阅。
              </div>
            ) : !canSearchExternal ? (
              <div className="add-hint-box">
                {session.cquBindStatus === 'deleting'
                  ? '解绑期间无法查询外部课表。'
                  : '绑定后可搜索教师、教室等课表。'}
                {!personal.action && (
                  <a className="add-bind-link" href={session.cquBindStatus === 'deleting' ? `${AUTH_BASE_URL}/settings/cqu` : bindHref}>
                    查看或修复绑定
                  </a>
                )}
              </div>
            ) : (
              <div className="add-card">
                {reselectMode && <p className="add-hint">重选失败后，请在上次提交 5 分钟后重试。</p>}
                <Tabs value={sourceType} onValueChange={handleTypeChange} className="add-external-tabs">
                  {!reselectMode && <TabsList className="add-source-tabs" aria-label="来源类型">
                    {availability.search_types.map((type) => (
                      <TabsTrigger className="add-touch-control" key={type} value={type} disabled={submitting}>
                        {SOURCE_TYPE_LABELS[type]}
                      </TabsTrigger>
                    ))}
                  </TabsList>}
                  <TabsContent value={sourceType} asChild
                    {...(reselectMode ? { role: 'group', 'aria-label': '选择教学班', 'aria-labelledby': undefined } : {})}>
                    <form className="add-external-panel" aria-busy={searchPending || submitting} onSubmit={(event) => {
                      event.preventDefault()
                      if (submitting || selectedCourse || searching || (sourceType !== 'admin_class' && keyword.trim().length < 2)) return
                      clearPendingSearch()
                      void runSearch({ sourceType, keyword, departmentId: selectedDepartment, grade: selectedGrade })
                    }}>

                      <p className="add-result-extra">
                        {displayedTerm ? `当前学期：${displayedTerm.name}` : '仅查询学校当前学期。'}
                      </p>
                      {!creationAvailable && <p className="add-result-extra">可搜索此类课表，暂不能订阅。</p>}
                      {sourceType === 'admin_class' && (
                        <div className="add-admin-filters">
                          <div className="add-field">
                            <Label htmlFor="department-select">选择学院</Label>
                            <DepartmentTreeSelect
                              id="department-select"
                              departments={departments}
                              loading={departmentsLoading}
                              disabled={submitting}
                              value={selectedDepartment}
                              onChange={handleDepartmentChange}
                            />
                            {selectedDepartment && (
                              <Button type="button" variant="ghost" size="default" disabled={submitting} onClick={() => handleDepartmentChange('')}>
                                清除学院筛选
                              </Button>
                            )}
                            {departmentsLoading && departmentsSchoolLookup && <p role="status" className="add-result-extra">正在向学校查询，可能需要一点时间。</p>}
                          </div>
                          <div className="add-field">
                            <Label htmlFor="grade-select">年级</Label>
                            <Select disabled={submitting} value={selectedGrade} onValueChange={handleGradeChange}>
                              <SelectTrigger className="add-touch-control" id="grade-select" aria-label="年级">
                                <SelectValue placeholder="全部年级" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="all">全部</SelectItem>
                                {gradeOptions.map((year) => (
                                  <SelectItem key={year} value={year}>
                                    {year}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <Label htmlFor="external-keyword">搜索班级</Label>
                          <div className="add-search-field">
                            <Search aria-hidden />
                            <Input
                              ref={keywordInput}
                              id="external-keyword"
                              type="search"
                              aria-describedby="external-search-help"
                              aria-label="搜索班级"
                              placeholder="输入班级名称关键词（可选）"
                              value={keyword}
                              disabled={submitting}
                              onChange={(event) => onKeywordChange(event.target.value)}
                            />
                          </div>
                          {departmentsError && (
                            <Alert variant="destructive">
                              <AlertDescription className="add-error-row">
                                <span>院系列表加载失败，可先直接搜索班级。</span>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="default"
                                  disabled={departmentsLoading || submitting}
                                  onClick={() => void loadDepartments()}
                                >
                                  重试
                                </Button>
                              </AlertDescription>
                            </Alert>
                          )}
                        </div>
                      )}

                      {sourceType !== 'admin_class' && !selectedCourse && (
                        <div className="add-field">
                        <Label htmlFor="external-keyword">搜索{SOURCE_TYPE_LABELS[sourceType]}</Label>
                        <div className="add-search-field">
                          <Search aria-hidden />
                          <Input
                            type="search"
                            id="external-keyword"
                            aria-describedby="external-search-help"
                            ref={keywordInput}
                            aria-label={`搜索${SOURCE_TYPE_LABELS[sourceType]}`}
                            placeholder={SEARCH_PLACEHOLDERS[sourceType]}
                            value={keyword}
                            disabled={submitting}
                            onChange={(event) => onKeywordChange(event.target.value)}
                          />
                        </div>
                        </div>
                      )}

                      {!selectedCourse && <p id="external-search-help" className="add-hint">{sourceType === 'admin_class' ? '可按学院、年级筛选，也可直接搜索班级。' : '输入至少两个字符后自动搜索。'}</p>}
                      {selectedCourse && <div className="add-field"><h3 ref={teachingClassHeading} tabIndex={-1} className="add-result-name" aria-describedby={searching ? 'external-lookup-status' : errorMessage ? 'external-search-error' : undefined}>{selectedCourse.name} · 选择教学班</h3><Button type="button" variant="outline" disabled={submitting} onClick={chooseAnotherCourse}>重新选择课程</Button></div>}
                      {!selectedCourse && <Button className="add-touch-control" type="submit" variant="outline"
                        disabled={submitting || searching || (sourceType !== 'admin_class' && keyword.trim().length < 2)}
                        aria-describedby="external-search-help">
                        搜索
                      </Button>}
                      {truncated && <p className="add-warning" role="status">结果可能不完整，请缩小搜索范围。</p>}
                      {searchPending && <>
                        {schoolLookupActive && <p className="add-searching" role="status">正在向学校查询，可能需要一点时间。</p>}
                        {searchResults.length === 0
                          ? <LoadingRegion id="external-lookup-status" label="搜索中…"><SearchResultsSkeleton /></LoadingRegion>
                          : <span id="external-lookup-status" className="sr-only" role="status">搜索中…</span>}
                      </>}

                      {searchResults.length > 0 && selectionHelp === 'external-selection-help' && <p id="external-selection-help" className="add-warning">本次结果暂不能选择，请重新搜索。</p>}
                      {searchResults.length > 0 && (
                        <ul ref={teachingClassResults} className="add-results" aria-label="搜索结果" role="list" aria-busy={searchPending}>
                          {searchResults.map((item) => (
                            <li key={item.id} className="add-result">
                              <div className="add-result-info">
                                <p className="add-result-name">{item.name}</p>
                                {item.extra && <p className="add-result-extra">{item.extra}</p>}
                              </div>
                              {sourceType === 'course' && !selectedCourse ? (
                                <Button className="add-touch-control" type="button" size="default" aria-label={`选择课程${item.name}`} disabled={submitting || searchPending || !selectionToken || !currentTerm} aria-describedby={selectionHelp} onClick={() => void selectCourse(item)}>选择教学班</Button>
                              ) : !reselectMode && isExternalSubscribed(item.id) ? (
                                <Button
                                  variant="outline"
                                  size="default"
                                  disabled
                                  aria-label={`已订阅${item.name}`}
                                >
                                  <Check aria-hidden />
                                  已订阅
                                </Button>
                              ) : (
                                <ActionButton
                                  className="add-touch-control"
                                  type="button"
                                  size="default"
                                  state={subscribeFeedback.stateOf(item.id)}
                                  labels={{
                                    idle: reselectMode ? '重选教学班' : '订阅',
                                    loading: reselectMode ? '提交中…' : '订阅中…',
                                    success: reselectMode ? '已提交' : '已订阅',
                                    error: '失败，重试',
                                  }}
                                  disabled={activeSubmission === item.id
                                    ? false : submitting || !creationAvailable || !selectionToken || !currentTerm || searchPending || subscriptionsUnavailable || (!reselectMode && subs.atLimit)}
                                  aria-describedby={selectionHelp ?? (!reselectMode && subs.atLimit ? 'external-limit' : undefined)}
                                  aria-label={`${reselectMode ? '重选' : '订阅'}${item.name}`}
                                  onClick={() => void handleExternalSubscribe(item)}
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      {searched && !searching && !errorMessage && searchResults.length === 0 && (
                        <PageState
                          state="empty"
                          title="未找到结果"
                          description={selectedCourse
                            ? '此课程暂无教学班，可重新选择课程。'
                            : sourceType === 'admin_class' ? '试试其他班级名称，或放宽学院、年级筛选。' : '试试更短的关键词，或检查输入是否有误。'}
                          action={!selectedCourse && (keyword || selectedDepartment || selectedGrade !== 'all') ? (
                            <Button type="button" variant="outline" onClick={() => { clearSearch(); keywordInput.current?.focus() }}>
                              {sourceType === 'admin_class' ? '清空搜索和筛选' : '清空搜索'}
                            </Button>
                          ) : undefined}
                        />
                      )}

                      {!reselectMode && subs.atLimit && (
                        <p className="add-warning" id="external-limit">
                          {subs.creationCount ? '外部订阅已满，可在「我的订阅」中删除不再需要的外部课表。' : '当前账号没有外部订阅额度，可搜索课表。'}
                        </p>
                      )}
                      {submitError && (
                        <Alert variant="destructive">
                          <AlertDescription>
                            {submitError}{/[。！？]$/.test(submitError) ? '' : '。'}所选内容已保留，可重试提交。
                          </AlertDescription>
                        </Alert>
                      )}
                    </form>
                  </TabsContent>
                </Tabs>
              </div>
            )}
          </section>

          {errorMessage && (
            <Alert id="external-search-error" variant="destructive">
              <AlertDescription className="add-error-row">
                <span>{errorMessage}</span>
                {needsRepair && (
                  <>
                    {' '}
                    <a href={repairBindHref} className="add-bind-link">
                      重新绑定重庆大学统一认证账号
                    </a>
                  </>
                )}
                {!needsRepair && (
                  <Button
                    type="button"
                    variant="outline"
                    size="default"
                    ref={searchRetryButton}
                    disabled={submitting || searchPending}
                    onClick={retrySearch}
                  >
                    重试搜索
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}
    </>
  )
}
