// 外部课表 wire 与持久化契约：Worker 的 RPC 校验、采集、D1 映射与前端 DTO 共同消费。
// 只放纯类型，运行时校验仍留在各调用方。

/** 学校当前学期；搜索与教学班接口共用。 */
export interface ExternalSession {
  id: string;
  name: string;
}

/** 院系树节点；`children` 缺省表示叶子。 */
export interface ExternalDepartment {
  id: string;
  name: string;
  children?: ExternalDepartment[];
}

/** 搜索结果条目；`extra` 可为空字符串。 */
export interface ExternalItem {
  id: string;
  name: string;
  extra: string;
}

/** D1 `subscriptions.external_state`：新版外部订阅的生命周期。 */
export type ExternalState = "active" | "expired" | "reselecting";

/** D1 `subscriptions.import_quality`：采集结果相对上游课表的完整度。 */
export type ExternalImportQuality = "complete" | "partial" | "empty";
