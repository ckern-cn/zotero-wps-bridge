# HTTP citing protocol 实现说明

Zotero 的协议文档：

- https://www.zotero.org/support/dev/client_coding/http_integration_protocol
- https://github.com/zotero/zotero/blob/master/chrome/content/zotero/xpcom/httpIntegrationClient.js

## 事务

```
WPS                                   Zotero
 |  POST /wps/execCommand              |
 |  {token, command, docId}  --------> |
 |                                    |  Zotero.Integration.execCommand('http', ...)
 |  {command:"Application.getActiveDocument"}
 |  <-------------------------------- |
 |  POST /wps/respond                 |
 |  {token, payload:{documentID,...}} |
 |  ...                               |
 |  {command:"Document.complete"}     |
 |  <-------------------------------- |
 |  （不回复，事务结束）                |
```

- 每条命令都必须回复，除了 `Document.complete`。
- 回复的 `payload` 就是命令的返回值；出错时回复：

  ```json
  { "error": "Error", "message": "...", "stack": "..." }
  ```

  用户可见的错误使用 `"error": "Alert"`，Zotero 会把它当作 `Zotero.Exception.Alert`。
- Zotero 默认 23119 端口；测试环境可以通过 `extensions.zotero.httpServer.port` 修改。

## 已实现的文字处理器命令

| 命令 | WPS 实现 |
| --- | --- |
| `Application.getActiveDocument` | 返回文档 ID、`outputFormat: "html"`、`supportedNotes: ["footnotes", "endnotes"]`、`supportsImportExport: true`、`processorName: "WPS Writer"` |
| `Document.displayAlert` | `alert` / `confirm`；三按钮对话框拆成两步 |
| `Document.activate` | `doc.Activate()` |
| `Document.canInsertField` | 光标不在超链接中时允许 |
| `Document.setDocumentData` / `getDocumentData` | 自定义文档属性 `ZOTERO_PREF_*` |
| `Document.cursorInField` | 光标所在/前一个 Zotero 域 |
| `Document.insertField` | `range.Fields.Add(range, 81)`；noteType 1/2 会先创建脚注/尾注 |
| `Document.insertText` | HTML → WPS 富文本 |
| `Document.getFields` | 按文档顺序收集正文/脚注/尾注中的 Zotero 域 |
| `Document.convert` | 正文 ↔ 脚注 ↔ 尾注 |
| `Document.convertPlaceholdersToFields` | 把 `https://www.zotero.org/?id` 超链接转成域 |
| `Document.setBibliographyStyle` | 保存到 `_ZOTERO_BIBSTYLE_*` |
| `Document.exportDocument` / `importDocument` | 导出为标记 + 超链接；导入时恢复域与文档数据 |
| `Document.complete` | 结束事务，清理临时域 |
| `Field.delete` / `select` / `removeCode` | `Delete` / `Select` / `Unlink` |
| `Field.setText` / `getText` / `setCode` | 域结果/域代码读写 |

已实现导出/导入文档和尾注。未实现书签（Bookmarks）存储模式。

## 域代码

Zotero 期望的 HTTP 引文域代码：

```
ITEM CSL_CITATION {"citationID":"...","properties":{...},"citationItems":[...]}
BIBL {"bibliography":[...]} CSL_BIBLIOGRAPHY
TEMP
```

WPS 文档中保存为 Word 兼容格式：

```
 ADDIN ZOTERO_ITEM CSL_CITATION {"citationID":"...","properties":{...},"citationItems":[...]}
 ADDIN ZOTERO_BIBL {"bibliography":[...]} CSL_BIBLIOGRAPHY
TEMP
```

转换逻辑在 `src/shared/protocol.js`：

- `toHTTPFieldCode()`：去掉通用 `ADDIN ZOTERO_` 前缀（含 `ADDIN ZOTERO_TEMP`）；
- `toWPSFieldCode()`：为引文/参考文献添加 `ADDIN ZOTERO_` 前缀和首尾空格；
- `{}`、`TEMP` 与 `ADDIN ZOTERO_TEMP` 都视为临时域。

## 文档数据

Zotero 通过 `Document.getDocumentData` / `setDocumentData` 读写一段字符串：

- 新建文档为 `<data data-version="3">...</data>`；
- 插件把它按 255 字符分段写入 `ZOTERO_PREF_1`、`ZOTERO_PREF_2`…；
- 读回时按属性顺序拼接；
- `value="Http"`（HTTP 客户端）与 `value="Field"`（Word）互相转换；
- JSON 格式的文档数据会解析后改写 `prefs.fieldType`，再以单层 JSON 字符串保存/返回，不做二次编码；旧版本遗留的双层编码也会被识别。

## 域 ID

Zotero 只要求域 ID 在一次事务内稳定。实现使用 WPS `Field.Index` 作为内部索引，并分配短 ID：

- 事务开始时扫描全文，登记所有 Zotero 域；
- 新建域时分配随机 ID；
- `convertPlaceholdersToFields` 使用占位符 ID 作为域 ID；
- 事务结束后丢弃映射（WPS 的 Field 对象不能长期持有）；
- 引文 JSON 中的 `noteIndex` 使用真实注释序号：正文为 0，脚注/尾注为 1-based 序号。

## 富文本

Zotero 的 `outputFormat` 为 `html`，因此 `Field.setText` 收到的是 HTML，例如：

```html
<span style="font-style: italic">Doe</span> (2020)
```

`js/richtext.js` 解析 HTML 并逐段插入 WPS：

- 文本节点：`Range.InsertAfter()`，然后对插入的区间设置字体；
- 支持 `b/strong`、`i/em`、`u`、`s/del`、`sup/sub`、`span` 的 `font-weight/font-style/text-decoration/color/vertical-align`；
- 支持 `a` 超链接（包括 Zotero 笔记占位符）；
- 支持 `p/div/br`、标题、引用块、列表、表格的简单降级；
- 参考文献表会识别 `.csl-entry`、`.csl-left-margin`、`.csl-right-inline`，并用 `\t` 和段落格式还原悬挂缩进。

## 为什么使用同步 XHR

WPS 的 JS API 对象生命周期不可靠，且引文对话框打开期间用户仍可能切换文档。同步 XHR 会让 WPS 的加载项页面在整个事务期间保持阻塞，避免用户在事务中途编辑文档导致域索引失效。

代价是事务期间 WPS 界面无响应。如果长时间无响应，可以在 Zotero 设置中使用“强制重置卡住的事务”，然后重启 WPS。

## Zotero 11 兼容性

- Zotero 11 仍使用两参数端点处理器 `init(data, sendResponse)`；`/wps/*` 的异步回调式响应保持兼容。
- 请求头保存在大小写无关的 `Zotero.Server.Headers` 代理中，CORS 通过 `handler.headers.origin` 读取 `Origin`。
- Zotero 11 会校验 `Host` 头，只接受 `127.0.0.1`、`[::1]` 或 `localhost`（可带端口）；其他值会被拒绝（`400`，`Bad request` 或 `Invalid Host header`），且不会附加 CORS 头。WPS 与本地 Node 请求使用本地回环地址，满足该限制。
- 插件声明的兼容范围为 `7.0`–`11.9.9`，官方更新清单仍为 `https://zw.ckern.cn/updates.json`。

## 重试、端口与错误分类

WPS 加载项只在幂等端点上做有界自动重试（`/wps/ping`、`/wps/status`、`/wps/heartbeat`、`/wps/layout`、`/wps/reset`，最多 3 次）。`/wps/execCommand` 与 `/wps/respond` 属于事务请求，不会在原端口上盲目重放；只有确认 Zotero 已迁移到另一个可用端口时才允许重试一次。

端口探测失败会立即清空缓存的端口；配置端口和 `23119`–`23131` 都不可达时，`ensureBridgePort()` 返回 `0`，错误会按连接失败处理。响应按以下类型分类：

| 情况 | 分类 | WPS 侧提示 |
| --- | --- | --- |
| 连接被拒绝/状态码 0 | `connection` | 无法连接 Zotero |
| 请求超时（`TimeoutError`） | `timeout` | Zotero 响应超时 |
| HTTP 403 | `invalid-token` | 访问令牌无效 |
| HTTP 503 | `busy` | 另一个文档的事务正在处理 |
| HTTP 504 | `transaction-reset` | 事务被重置或超时，请重试 |
| 其他非 200 | `http-error` / `conflict` | 显示状态码与响应文本 |

Zotero 插件关闭时会等待在途安装、状态查询、布局切换等任务结束（最长 5 秒），再恢复被包装的 Zotero 方法、注销端点和设置页；升级或安装失败时会恢复旧加载项目录和三个注册表文件，避免留下半安装状态。
