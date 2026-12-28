import { useEffect, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { ArrowRight, ChevronDown } from 'lucide-react'
import {
  Button,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@cqu-moe/ui'
import { authLoginUrl } from '@/config/auth'
import { useSession } from '@/providers/app'
import './docs.css'

const jsonFields = [
  { name: 'semester', type: 'string', desc: '学期短名，如 "2025秋"' },
  { name: 'semester_start', type: 'string', desc: '学期开始日期，YYYY-MM-DD' },
  { name: 'generated_at', type: 'string', desc: '生成时间，ISO 8601 含时区' },
  { name: 'events[].name', type: 'string', desc: '课程或考试名称' },
  { name: 'events[].type', type: 'string', desc: '"course" 或 "exam"' },
  { name: 'events[].instructor', type: 'string', desc: '任课教师；考试为空字符串' },
  { name: 'events[].location', type: 'string', desc: '教室或考场' },
  { name: 'events[].day_of_week', type: 'int', desc: '1（周一）至 7（周日）' },
  { name: 'events[].start_time', type: 'string', desc: '开始时间，ISO 8601 含时区' },
  { name: 'events[].end_time', type: 'string', desc: '结束时间，ISO 8601 含时区' },
  { name: 'events[].week', type: 'int|null', desc: '教学周次；考试为 null' },
  { name: 'week_courses', type: 'array', desc: '可选。仅按教学周安排的课程，按教学班分列' },
]

function Token() {
  return <span className="docs-token">{'{令牌}'}</span>
}

function EndpointCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="docs-card">
      <h3 className="docs-card-title">
        <span className="get-badge">GET</span> {title}
      </h3>
      {children}
    </section>
  )
}

function openApiReference() {
  const api = document.getElementById('endpoints')
  if (api instanceof HTMLDetailsElement) api.open = true
}

export default function Docs() {
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    if (hash === '#endpoints') openApiReference()
    document.getElementById(hash.slice(1))?.scrollIntoView?.()
  }, [hash])
  return (
    <div className="docs-content">
      <DocsBody />
    </div>
  )
}

function DocsBody() {
  const { publicUrl, isAuthenticated } = useSession()

  return (
    <>
      <PageHeader title="使用指南与 API" description="把课表订阅到日历，了解更新和分享方式。" />
      <nav className="docs-toc" aria-label="本页目录">
        <a href="#subscribe">订阅到日历</a>
        <a href="#refresh">同步与更新</a>
        <a href="#links">链接与分享</a>
        <a href="#endpoints" onClick={openApiReference}>开发者 API</a>
      </nav>
      <section id="subscribe" className="docs-guide" aria-labelledby="subscribe-heading">
        <h2 id="subscribe-heading" className="docs-section-title">
          订阅到你的日历
        </h2>
        <ol className="docs-steps">
          <li>
            <h3>复制课表链接</h3>
            <p>
              在「我的订阅」中找到课表，点击「复制链接」。课程和考试都需要时，只订阅「我的全部课表」即可，避免日程重复。
            </p>
          </li>
          <li>
            <h3>在日历中添加订阅</h3>
            <p>
              打开 Apple 日历、Google Calendar 或 Outlook，选择通过网址订阅日历，粘贴链接并保存。下载 ICS 文件再导入只能获取一次日程。
            </p>
          </li>
          <li>
            <h3>等待日历获取日程</h3>
            <p>
              首次加载可能需要几分钟。想马上核对时间和地点，可在「我的订阅」中点击「查看课表」。
            </p>
          </li>
        </ol>
        <Button asChild variant="outline">
          {isAuthenticated ? (
            <Link to="/dashboard">前往我的订阅 <ArrowRight aria-hidden="true" /></Link>
          ) : (
            <a href={authLoginUrl(new URL('/dashboard?setup=1', window.location.origin).href)}>
              登录并订阅课表 <ArrowRight aria-hidden="true" />
            </a>
          )}
        </Button>
      </section>

      <h2 id="refresh" className="docs-section-title">同步与更新</h2>
      <section className="docs-card">
        <h3 className="docs-card-lead">课表改了，日历还没更新？</h3>
        <p className="docs-card-text">
          先在「我的订阅」里点「查看课表」。如果网页上还是旧安排，点击「同步个人课表」或对应课表的「同步」。同步次数和间隔可在「同步与额度」中查看。
        </p>
        <p className="docs-card-text">
          如果网页已更新，请等日历应用下次刷新，无需重复订阅。
        </p>
      </section>

      <h2 id="links" className="docs-section-title">链接与分享</h2>
      <section className="docs-card">
        <h3 className="docs-card-lead">只想让同学查看课表？</h3>
        <p className="docs-card-text">
          在课表的「更多」菜单中选择「管理共享链接」。如果已开通共享，点击「新建共享链接」，只勾选「日历网页查看」，再复制网页链接发给对方。
        </p>
        <p className="docs-card-text">
          拿到链接的人无需登录就能访问。请保管好自己的默认链接。删除共享链接可停止后续访问，已经下载的日程仍会保留。
        </p>
      </section>

      <details className="docs-api" id="endpoints">
        <summary>开发者 API <ChevronDown size={16} aria-hidden="true" /></summary>
        <section className="docs-card">
          <h2 className="docs-card-lead">什么是链接令牌？</h2>
          <p className="docs-card-text">
            在「我的订阅」中点击「复制链接」，即可获得类似下面的地址。
          </p>
          <code className="docs-code">
            {publicUrl}/api/v2/calendar/<strong>abc123ef</strong>/calendar.ics
          </code>
          <p className="docs-card-text">
            其中{' '}
            <code className="docs-inline-code">
              <strong>abc123ef</strong>
            </code>{' '}
            部分就是链接令牌。将下方端点中的{' '}
            <code className="docs-inline-code">
              <Token />
            </code>{' '}
            替换为你的令牌即可访问。
          </p>
          <p className="docs-card-text">
            默认链接支持全部 5 种格式。共享链接只允许访问选定的格式，其他请求会返回 403。
          </p>
        </section>

        <h2 className="docs-section-title">公开端点</h2>
        <p className="docs-section-description">
          请求使用链接令牌授权，无需登录。
        </p>

        <EndpointCard title="ICS 日历订阅">
          <code className="docs-code">
            {publicUrl}/api/v2/calendar/
            <Token />
            /calendar.ics
          </code>
          <p className="docs-card-text">
            标准 ICS 格式。将此链接添加到 iOS 日历、Google Calendar、Outlook
            等日历应用，即可订阅并自动同步课表。
          </p>
        </EndpointCard>

        <EndpointCard title="格式化事件 JSON">
          <code className="docs-code">
            {publicUrl}/api/v2/calendar/
            <Token />
            /data.json
          </code>
          <p className="docs-card-text">
            将周次展开为具体日期的事件列表，适合程序化处理或导入 Notion 等工具。
          </p>
          <p className="docs-card-text">
            外部课表中只安排教学周的课程显示在网页底部的「整周」行。原始和格式化 JSON
            都保留课程名（name）和周次（weeks），记录类型（kind）为 week_only。
            教务提供时还包括课程代码（course_code）、教学班号（class_number）、教师（instructor）和实验项目（experiment_name）。
            ICS 和 CSV 只导出有具体时间的日程。
          </p>
          <Table className="docs-fields-table">
            <TableHeader>
              <TableRow>
                <TableHead className="docs-col-field">字段</TableHead>
                <TableHead className="docs-col-type">类型</TableHead>
                <TableHead>说明</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jsonFields.map((field) => (
                <TableRow key={field.name}>
                  <TableCell className="docs-cell-mono docs-cell-name">{field.name}</TableCell>
                  <TableCell className="docs-cell-mono docs-cell-type">{field.type}</TableCell>
                  <TableCell className="docs-cell-desc">{field.desc}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </EndpointCard>

        <EndpointCard title="CSV 导出">
          <code className="docs-code">
            {publicUrl}/api/v2/calendar/
            <Token />
            /data.csv
          </code>
          <p className="docs-card-text">
            UTF-8 BOM 编码，Excel 可直接打开并正确显示中文。列顺序与 data.json events 字段一致。
          </p>
          <code className="docs-code">
            name, type, instructor, location, day_of_week, start_time, end_time, week
          </code>
          <p className="docs-note">
            时间列为 ISO 8601 格式含时区（如{' '}
            <code className="docs-inline-code">2025-09-01T08:30:00+08:00</code>）；考试行 week
            列为空。
          </p>
        </EndpointCard>

        <EndpointCard title="原始数据 JSON">
          <code className="docs-code">
            {publicUrl}/api/v2/calendar/
            <Token />
            /origin.json
          </code>
        </EndpointCard>

        <EndpointCard title="网页查看">
          <code className="docs-code">
            {publicUrl}/view/
            <Token />
          </code>
          <p className="docs-card-text">
            在浏览器中直接查看课表的只读日历页面，无需登录。适合分享给他人或在不支持 ICS
            订阅的场景下查阅。
          </p>
        </EndpointCard>
      </details>
    </>
  )
}
