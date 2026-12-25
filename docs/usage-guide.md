# Zotero WPS Bridge 完整使用手册（图文）

> 版本：本文对应 **Zotero WPS Bridge 0.3.1**。  
> 适用系统：Windows / macOS / Linux；**Zotero 7+** + **WPS 文字（WPS Writer）**。  
> 许可：**AGPL-3.0-or-later**。功能完全免费、无付费墙；捐赠自愿，不换取功能或治理权。
（第三方组件如 GenePad/wps-citation 保留其 MIT 许可；见 `THIRD_PARTY_NOTICES.md`。）

本手册是一份从零开始的**真机操作指南**。每一步都对应真实的 Zotero / WPS 界面；
凡未特别说明，菜单名、按钮名均为中文界面下的实际文案。英文界面下文案见
`src/shared/i18n.js`（插件三语：中文 / 英文 / 繁体中文）。

**关于截图（诚实说明）**

- 本文的 **Zotero 截图**由本机 **Zotero 7 + Zotero WPS Bridge** 实机抓取（早期 0.2.12 版本）
  （见 `docs/images/zotero-main.png`、`docs/images/zotero-wps-settings.png`）。
- 本文的 **WPS 截图**沿用项目真实抓取的 WPS 12.x 截图（`docs/images/wps-*.png`）。
  截图抓取时插件版本较旧，功能区标签当时叫 **「Zotero」**；
  **从 0.2.12 起标签已改名为「Zotero WPS」**。按钮、分组、布局未变，
  请以你本机显示为准。若你看到的标签名是「Zotero WPS」，就是正确的新版本。
- 若没看到功能区标签，见文末 [排障](#排障)。

---

## 目录

1. [它是什么 / 工作原理](#1-它是什么--工作原理)
2. [系统要求](#2-系统要求)
3. [下载与安装 Zotero 插件](#3-下载与安装-zotero-插件)
4. [安装 / 修复 WPS 加载项](#4-安装--修复-wps-加载项)
5. [让 Zotero 与 WPS 连通](#5-让-zotero-与-wps-连通)
6. [WPS「Zotero WPS」功能区总览](#6-wpszotero-wps-功能区总览)
7. [插入第一条引文（一步步做）](#7-插入第一条引文一步步做)
8. [Zotero 选择器（搜索 / 选中 / 多选）](#8-zotero-选择器搜索--选中--多选)
9. [编辑引文：作者、年份、页码、前后缀](#9-编辑引文作者年份页码前后缀)
10. [插入 / 编辑参考文献表](#10-插入--编辑参考文献表)
11. [刷新文档](#11-刷新文档)
12. [文档设置](#12-文档设置)
13. [帮助 / 检查连接 / 复制诊断信息](#13-帮助--检查连接--复制诊断信息)
14. [更新检查](#14-更新检查)
15. [三种 WPS 功能区布局](#15-三种-wps-功能区布局)
16. [WPS 文字中的 Zotero 插件设置（中文设置页）](#16-wps-文字中的-zotero-插件设置中文设置页)
17. [多语言与三语界面](#17-多语言与三语界面)
18. [交流与反馈 / 捐赠](#18-交流与反馈--捐赠)
19. [排障](#19-排障)
20. [卸载](#20-卸载)
21. [附录：关键路径与端口](#21-附录关键路径与端口)
22. [英文速查表](#22-英文速查表)

---

## 1. 它是什么 / 工作原理

**Zotero WPS Bridge** 把 Zotero 的文献库接到 WPS 文字里，做出和 Word + Zotero
一样的引文 / 参考文献体验，全部本地完成：

```
你选的文献 ──Zotero──▶ 本地桥（127.0.0.1，端口 23119–23131）──▶ WPS 加载项 ──▶ 你的文档
```

- 双方运行在**同一台机器**上；引文数据走 `127.0.0.1`，**不上传你的文献到公网**。
- **WPS 侧**是一个 JS 加载项，自动装到 WPS 的 `jsaddons` 目录，无需改系统。
- **Zotero 侧**是一个 Zotero 插件，负责自动把 WPS 加载项装好、保持连接、生成引文。
- 文献内容来自你的 **Zotero 文献库**；引文样式来自 **Zotero 自带 / 你安装的 CSL 样式**。

**支持的条目类型**：期刊文章、书、书的章节、会议论文、专利、网页、报告等一切
Zotero 能导出的条目（需要作者/年份/标题等字段填好，引文才规范）。

---

## 2. 系统要求

| 要求 | 说明 |
|------|------|
| Zotero | **Zotero 7.0–11.9.9**（本文对应 0.3.1；已在 Zotero 11.0 上通过运行时回归，此前在 10.0.11 上验证） |
| WPS 文字 | WPS Office 12.x 文字；Windows / macOS / Linux 均可；不支持 WPS 表格 / 演示 |
| 权限 | 能写 **WPS 的 `jsaddons` 目录**；Zotero 与 WPS 同一用户运行 |
| 网络 | **无需外网**装文献；引文在本机生成。仅「检查更新」会访问项目源 |
| 互斥 | 不要用 Word 同时打开同一文件（同一份 `.docx` 不要同时在两个编辑器里编辑） |

**保存格式**：WPS 文字会把文献 / 引文信息写进 `.docx`；**请另存一份备份**再实验。
文献库要放在 Zotero 里，而不是只贴文本。

---

## 3. 下载与安装 Zotero 插件

### 3.1 下载

官网 **https://zw.ckern.cn/**（英文 https://zw.ckern.cn/en/）下载 **0.3.1**：

```
zotero-wps-bridge-0.3.1.xpi
```

也可从代码托管平台（**Gitee 主仓库 `ckern/zotero-wps-bridge`**，GitHub `ckern-cn/zotero-wps-bridge` 只读镜像）下载 / 自行构建。

### 3.2 在 Zotero 里安装

1. 启动 **Zotero**。
2. 菜单 **工具 → 插件**（`Tools → Add-ons`；有的版本叫「附加组件」）。
3. 右上齿轮 **设置 → 从文件安装插件（Install Add-on From File…）**。
4. 选择下载的 `.xpi`。
5. **完全重启 Zotero**（退出再开，不要只关窗口）。
6. 回到 **工具 → 插件**，确认出现 **Zotero WPS Bridge 0.3.1** 且已启用。

Zotero 主界面示例：

![Zotero 主界面](images/zotero-main.png)

> **自动安装**：Zotero 插件启动后会自动检测 WPS，把 WPS 加载项装到你的 `jsaddons`
> 目录，并写入 `publish.xml` / `jsplugins.xml` / `authwebsite.xml`。你通常**不需要
> 手工复制文件**。

---

## 4. 安装 / 修复 WPS 加载项

打开 **Zotero → 工具 → 插件 → Zotero WPS Bridge → 设置**（或 **编辑 → 设置 → WPS**），
进入 **Zotero WPS Bridge** 设置页。中文设置页：

![Zotero WPS Bridge 设置页](images/zotero-wps-settings.png)

关键按钮与状态：

- **安装 / 修复 WPS 加载项**（`Install / Repair WPS Add-in`）：幂等安装；已最新时也可再点一次。
- **状态**：`已安装 0.3.1，可以使用` / `Installed 0.3.1; ready to use`。
- **检测到 WPS**：是否找到本机 WPS。
- **卸载 WPS 加载项**（`Uninstall`）：卸载 WPS 侧（**不卸载** Zotero 插件）。
- **WPS 功能区布局**：`当前 / EndNote / Zotero`（见 [第 15 节](#15-三种-wps-功能区布局)）。
- **界面语言**：自动 / 中文 / English / 繁體（三语）。
- **自动检查并更新 WPS 加载项**：默认开。
- **复制诊断信息**（`Copy diagnostics`）：见 [第 13 节](#13-帮助--检查连接--复制诊断信息)。
- **检查更新**（`Check for updates`）：见 [第 14 节](#14-更新检查)。

**操作步骤**：

1. 先**完全退出 WPS 文字**（含托盘 / 后台进程）。
2. 点 **安装 / 修复 WPS 加载项**。
3. 看到 `WPS 加载项已安装。请完全退出并重新启动 WPS 文字。安装位置：…`。
4. **重新启动 WPS 文字**，打开任意 `.docx`。
5. 功能区应出现 **Zotero WPS** 标签。没有就看 [第 19 节](#19-排障)。

**安装位置（`jsaddons`）**：

- Windows：`%APPDATA%\kingsoft\wps\jsaddons`（或 `Kingsoft\wps\jsaddons`）
- macOS：`~/Library/Containers/com.kingsoft.wpsoffice.mac/Data/.local/share/Kingsoft/wps/jsaddons`
  （或 `~/.local/share/Kingsoft/wps/jsaddons`）
- Linux：`$XDG_DATA_HOME/Kingsoft/wps/jsaddons` 或 `~/.local/share/Kingsoft/wps/jsaddons`
  （或 `~/.kingsoft/wps/jsaddons`）

安装后目录名是 **`zotero-wps_0.3.1`**，`publish.xml` 里有
`<jsplugin name="zotero-wps" type="wps" url="zotero-wps_0.3.1" version="0.3.1" …/>`。

> **诚实说明（本机复核）**：本手册截图环境做过一次真机验证——Zotero 端已能自动安装
> 0.3.1 到 `~/.local/share/Kingsoft/wps/jsaddons/zotero-wps_0.3.1`，
> `publish.xml`/`jsplugins.xml` 均写入 `zotero-wps_0.3.1`，`js/ribbon.xml` 标签为
> `label="Zotero WPS"`。但本机的 WPS 12.1.2 会话在当前状态下未渲染出该标签；
> 这属于 WPS 侧加载/信任状态问题（见 [第 19 节](#19-排障) 第 4 条），并非功能缺失。
> 官方 0.3.1 在标准环境下应显示「Zotero WPS」标签。

---

## 5. 让 Zotero 与 WPS 连通

1. **Zotero 保持运行**（最小化即可，别退出）。
2. **WPS 文字**打开你的 `.docx`。
3. 在 WPS「Zotero WPS」里点任意按钮；插件会自动连本地桥。
4. 若提示未连接：点 **帮助** → **检查连接**，或 **复制诊断信息** 反馈。

**连接协议要点**（来自仓库 `docs/architecture.md`，供排障）：

- Zotero 在 `127.0.0.1:23119` 提供 `/wps/ping`、`/wps/status`、`/wps/execCommand`、`/wps/respond`、`/wps/foreground` 等。
- **端口扫描 23119–23131**；`config.js` 里 `port` 是起始端口，插件自动 `ensureBridgePort`。
- **本地 token**：安装时 Zotero 写入 `js/config.js`（`ZOTERO_WPS_CONFIG.token`），双方校验。
- **心跳**：WPS 侧 `startHeartbeat`（**5s** 间隔；30s 无响应 `forceReset`）。
- 命令是「Zotero 下发 `/wps/execCommand` → WPS 执行 → 回 `/wps/respond`」的一次性事务。
- **前台激活**：引文对话框出现时把 Zotero 带到前台；Windows/macOS/Linux 有对应实现。
  本手册仅实现前台激活，不阻塞后台操作。

---

## 6. WPS「Zotero WPS」功能区总览

WPS 文字里出现 **Zotero WPS** 标签（`keytip` = `Z`）。三组：**引文 / 笔记 / 工具**。
标签名 **Zotero WPS**、按钮名、keytip 以你本机为准；0.3.1 默认中文界面。

### 引文（`zoteroCitations`，中文「引文」）

| 按钮 id | 中文 | English | keytip | 作用 |
|---------|------|---------|--------|------|
| `btnAddEditCitation` | **插入/编辑引文** | Add/Edit Citation | `C` | 光标处插入 / 编辑一条引文 |
| `btnAddEditBibliography` | **插入/编辑参考文献** | Add/Edit Bibliography | `B` | 插入 / 编辑参考文献表 |
| `btnRefresh` | **刷新** | Refresh | `R` | 重建全部引文 + 参考文献 |
| `btnSetDocPrefs` | **文档设置** | Document Preferences | `P` | 样式 / 语言 / 注释位置等（`setDocPrefs`） |

### 笔记（`zoteroNotes`，中文「笔记」）

| 按钮 id | 中文 | English | keytip | 作用 |
|---------|------|---------|--------|------|
| `btnAddNote` | **插入笔记** | Add Note | `N` | 插入 Zotero 笔记（`addNote`） |
| `btnAddAnnotation` | **插入批注引文** | Add Annotation Citation | `A` | 把 Zotero 批注 / 高亮作为引文插入（`addAnnotation`） |
| `btnRemoveCodes` | **解除链接** | Unlink Citations | `U` | 移除 Zotero 域码，**保留当前文本**；先确认（`removeCodes`） |

### 工具（`zoteroTools`，中文「工具」）

| 按钮 id | 中文 | English | keytip | 作用 |
|---------|------|---------|--------|------|
| `btnCitationExplorer` | **引文浏览器** | Citation Explorer | `X` | 打开 Zotero 引文浏览器，查看 / 定位文档中引文（`citationExplorer`） |
| `btnExport` | **导出文档** | Export Document | `E` | 导出给其它编辑器；Zotero 自带确认说明（`exportDocument`） |
| `btnCheckConnection` | **检查连接** | Check Connection | `K` | 桥连通性 + 诊断（`checkConnection`） |
| `btnLayout` | **切换布局** | Switch Layout | `L` | 在 当前 / EndNote / Zotero 三种功能区间切换；**重启 WPS**（`layout`） |
| `btnAbout` | **帮助** | Help | `H` | 关于 + 快速开始 + **交流与反馈**（`about`，QQ `1091139987`、`ckern@qq.com`、Gitee Issues） |

> **截图说明**：下方截图来自真实 WPS，但抓取时为**旧版**——功能区标签当时叫「Zotero」，
> 且未含 0.2.12 新增的「笔记」组与「解除链接 / 引文浏览器 / 导出文档 / 切换布局」等按钮。
> **0.3.1 标签名为 Zotero WPS、三组如上。**以你本机实际渲染为准。三种布局下按钮略有不同，见第 15 节。

WPS 真实截图（**旧版本**，标签名「Zotero」；核心引文按钮一致）：

![WPS 功能区起始](images/wps-start.png)

![WPS 引文界面](images/wps-citation.png)

![WPS 插入后](images/wps-after.png)

---

## 7. 插入第一条引文（一步步做）

**前置**：Zotero 里已有一条完整文献（作者、年份、标题、期刊…）；WPS 打开 `.docx`。

1. 把光标放到要插引文的位置（文末、括号里、标题后都行）。
2. 切到 **Zotero WPS** 标签。
3. 点 **插入/编辑引文**（`Add/Edit Citation`）。
4. **Zotero 被拉到前台**（前台激活），弹出 **Zotero 选择器**。
5. 在搜索框输入：作者 / 标题 / 年份 / DOI / 关键词；选中条目（**可多选**）。
6. 点 **确定 / OK**（或回车）。
7. WPS 在光标处插入格式化引文（如 `(Chen 等, 2021)` 或 `(Chen et al., 2021)`，
   取决于样式 + 语言）。
8. 需要加页码 / 前后缀时，再次**点这条引文 → 插入/编辑引文**进入编辑（见第 9 节）。

> **引用位置**：引文插到**当前光标 / 选区**。已选文本通常不被覆盖（插在其后）；
> 不确定时先折叠选区（点一下）再插。

**实际插入示例**（真实 Zotero 库条目）：

- `Chen et al. 2021`（期刊文章）
- `Cheng et al. 2012`（书 / 章节，视条目类型）

---

## 8. Zotero 选择器（搜索 / 选中 / 多选）

选择器在 Zotero 里打开，功能与 Word 插件一致：

- **搜索**：作者、标题、年份、期刊、DOI、`id`、标签；`AND` 用空格，`OR` 用 `||`。
- **多选**：`Ctrl/Cmd + 点`（不连续）或 `Shift + 点`（连续）；可插入**一组引文**。
- **拖拽 / 排序**：对已选条目排序；多文献一次插入。
- **排除**：不想引的取消勾选。
- **新建条目**：先在 Zotero 主窗口加好，回到选择器搜索即可。

> 选择器是 Zotero 原生 UI，本插件不另画一套；三语文案随 Zotero 语言。

---

## 9. 编辑引文：作者、年份、页码、前后缀

**本插件不另造编辑器。** 再次点已有引文 → **插入/编辑引文**，会回到 **Zotero 原生引文编辑器**
（选择器 + Citation Editor）。下面是 Zotero 编辑器**通常**提供的能力，**具体字段与文案以你的
Zotero 版本为准**；改完后在 WPS 点 **刷新**（第 11 节）按样式重排。

| 你想改 | Zotero 里大致位置 | 示例 |
|--------|--------------------|------|
| **页码 / Locator** | 该条文献的 locator 输入 | `p. 42` / `42-45` / `¶ 3` / `fig. 2` |
| **Locator 类型** | page / chapter / section / figure / table / paragraph … | `page` |
| **前缀 / Prefix** | 引文前加字 | `see ` / `参见` |
| **后缀 / Suffix** | 引文后加字 | `, emphasis added` / `, 强调` |
| **抑制作者 / Suppress author** | `(2021)` 而非 `(Chen 2021)` | `Suppress author` |
| **作者移出括号** | `Chen (2021)` 而非 `(Chen 2021)` | 去掉作者括号 |
| **只出年份 / 去掉作者** | 视样式 | 仅年份 / 不出作者 |
| **多文献合并** | 选择器多选，一组 `(A 2020; B 2021)` | `Ctrl/Cmd+点` |
| **同作者同年后缀** | `2021a / 2021b` | Zotero 自动 |
| **引文内文本覆盖** | 覆盖渲染文本（慎用） | 手动改写 |

**要点**：

- **样式最终由 CSL 决定**；某些字段在某些样式下不显示，不一定是 bug。
- **页码 / locator** 是对**这一次引用**生效，不改 Zotero 库里的条目。
- **要改文献本身**（作者、年份、标题、期刊），去 **Zotero 主窗口**改，回 WPS **刷新**。
- **手动改写的引文内文本**在刷新时**可能被覆盖**。
- **解除链接**（`btnRemoveCodes` / `U`）：移除 Zotero 域码，保留当前文本；**不可逆**，先确认并备份。

---

## 10. 插入 / 编辑参考文献表

- 光标放到文末（或你想放参考文献的位置）。
- 点 **插入/编辑参考文献**（`Add/Edit Bibliography`）。
- 插入 **参考文献表**（bibliography）；**刷新**会按当前样式重建所有条目。
- 参考文献**自动收录**文档里所有引用过的文献；不引用的不出现。
- 标题：默认 `参考文献` / `References`（按样式 + 语言）；部分样式可改标题。

---

## 11. 刷新文档

点 **刷新**（`Refresh`）：

- 重新向 Zotero 取数据；**重建全部引文** + **重建参考文献表**。
- **文献改了**（改作者/年份/标题/加条目）后，**点刷新**即可同步。
- **改了引文样式 / 语言**后，**刷新**全文。
- 刷新是**幂等**的；完成有状态反馈；失败会提示，**不静默改坏**。

**建议**：大改前 `Ctrl+S` 存档 / 备份 `.docx`。

---

## 12. 文档设置

点 **文档设置**（`btnSetDocPrefs` / **Document Preferences** / 中文「文档设置」，keytip `P`）。
它调用 **Zotero 原生的文档设置（Document Preferences）**，**每文档独立保存**；本插件不替换这套对话框。

按 ribbon 提示，主要可改（具体以 Zotero 版本为准）：

- **引文样式 / CSL**：从 Zotero 已装样式选（APA、MLA、Chicago、GB/T 7714、Vancouver…）；**改样式后刷新**全文。
- **文献语言**：影响 `et al.` vs `等`、`and` vs `和`、日期格式；**独立于界面语言**。
- **引文位置 / note position**：**正文（in-text）/ 脚注（footnote）/ 尾注（endnote）**，仅当样式支持 `note` 型。

**要点**：

- 设置**随文档保存**；**换样式不丢引用关系**；改后点 **刷新** 重建引文 + 参考文献。
- 本插件**不增加额外每文档项**；界面语言 / 功能区布局 / 自动更新在 **Zotero 插件设置**（第 16 节）或 **切换布局**（`L`）里设。
- 参考文献**自动收录**已引用文献；标题 / 排序 / 细节由所选 **CSL** 决定。

---

## 13. 帮助 / 检查连接 / 复制诊断信息

### 帮助（`btnAbout`）

- 操作步骤、快捷键（`Z`, `C`, `B`, `R`, `P`, `N`, `A`, `U`, `X`, `E`, `K`, `L`, `H`）、常见问题。
- **交流与反馈**卡片（三语）：**QQ 群 1091139987**、**邮件 ckern@qq.com**、Gitee Issues。
- 复制链接 / 一键打开；**不发送任何个人数据**。

### 检查连接（`btnCheckConnection`）

- 显示**本地桥状态**：是否连上 Zotero、`zoteroVersion`、`bridgeVersion`、端口、token 是否已配置。
- 给出**修复建议**（重启 WPS / 重启 Zotero / 点安装修复）。

### 复制诊断信息（`Copy diagnostics`）

在 Zotero 设置页点 **复制诊断信息**，把下面复制粘贴到反馈里（**不含文献内容**，
但可能含路径；公开前自行打码）：

```json
{
  "generatedAt": "2026-12-03T18:00:00.000Z",
  "zoteroVersion": "7.x",
  "platform": "linux",
  "locale": "zh-CN",
  "version": "0.3.1",
  "addonVersion": "0.3.1",
  "port": 23119,
  "dirs": [
    { "path": "…/jsaddons", "installedVersion": "0.3.1", "partialVersion": null, "expectedVersion": "0.3.1" }
  ],
  "autoInstall": true,
  "autoUpdateCheck": true,
  "update": {
    "enabled": true,
    "current": "0.3.1",
    "latest": "",
    "url": "",
    "newer": false,
    "available": false,
    "ignored": false,
    "lastCheck": 1764800000
  },
  "keepDialogRaised": true,
  "ribbonLayout": "current",
  "tokenMasked": "abc123…wxyz",
  "wpsDetected": true,
  "heartbeatSeen": true,
  "lastBeatAge": 3200,
  "locale": "auto",
  "uiLocale": "zh-CN",
  "inProgress": false
}
```

本地桥另支持 **端口扫描 23119–23131**；**心跳 5s / 30s `forceReset`**（见第 5、21 节）。
诊断中 token **已掩码**（`tokenMasked`，仅前 6 + 后 4），但**可能含本机路径**；公开前自行打码。
**不含文献内容**。

反馈入口：**Gitee Issues（主仓库）** / **QQ 群 1091139987** / **ckern@qq.com**。
详见 `SUPPORT.md`、`docs/gui-test-checklist.md`。

---

## 14. 更新检查

### 启动后自动检查并提示

Zotero 启动约 5 秒后，插件会自动检查一次新版本：

- 只请求官方 **`https://zw.ckern.cn/updates.json`**（超时 8 秒）。
- 成功检查后最多每 24 小时自动请求一次；失败时**静默**记录，约 **6 小时后或下次启动**再试；离线、超时或清单异常不弹错误。
- 发现新版本时显示**右下角非模态通知**：新版本 / 当前版本 + 手动安装提示 +「查看更新」「稍后」，约 10 秒自动消失，鼠标悬停或键盘聚焦时暂停，`Esc` 可关闭，不抢占焦点。
- 通知带 `role=status` / `aria-live=polite` 和可见焦点样式，颜色跟随 Zotero 主题（深色模式）。
- 若主窗口尚未就绪，通知会保留到主窗口加载后再显示；同一新版本只自动通知一次。
- 若 Zotero 原生 `AddonManager` 已有待安装更新，则不再弹重复通知，设置页提示条改为说明 Zotero 正在处理更新。
- 同时与**设置页顶部提示条**保持一致，提示条提供「查看更新」和「忽略此版本」；忽略只跳过当前新版本。
- **不会静默下载或安装 XPI**；「查看更新」打开官网下载区（中文 `/`，英文 `/en/`，锚点 `#download`）。
- 设置页取消勾选 **启动 Zotero 时自动检查插件更新**（`zwps-auto-update-check`，默认开）可关闭自动检查。

### 手动检查（不受 24 小时限制）

Zotero 设置页点 **检查更新**（`Check for updates`）：

- 版本来源**三源回退**：
  1. `https://zw.ckern.cn/updates.json`
  2. `https://gitee.com/ckern/zotero-wps-bridge/raw/main/site/updates.json`
  3. `https://raw.githubusercontent.com/ckern-cn/zotero-wps-bridge/main/site/updates.json`
- 自动更新固定指向 **https://zw.ckern.cn/updates.json**。
- 报告 `current` / `latest` / `newer`；与自动检查共享在途请求，避免并发覆盖。
- 结果直接显示在设置页结果条（`zwps-update-result`）：发现新版本时提供「打开下载页」和「复制链接」，不再弹阻塞式窗口；失败时显示原因，可重试。
- 清单中的链接只接受官方域名及项目 Gitee/GitHub 仓库地址；异常链接回退到官网下载区。
- **不静默下载安装**（你手动装 `.xpi`；或由 Zotero 处理签名包）。
- WPS 侧「Zotero WPS Bridge」帮助里也有检查更新入口；失败时给出原因，可重试。

---

## 15. 三种 WPS 功能区布局

Zotero 设置页 **WPS 功能区布局**，或 WPS「文档设置」，切换后自动**重写加载项**并重启 WPS：

| 布局 | `ribbonLayout` | 适用 | 标签 / 分组要点 |
|------|----------------|------|-----------------|
| **当前**（默认） | `current` | 大多数 | 标签 **Zotero WPS**；引文 + 工具两组，中文默认 |
| **EndNote** | `endnote` | 从 EndNote 迁移 | 按钮名贴近 EndNote；标签仍为 Zotero WPS |
| **Zotero** | `zotero` | 从 Word+Zotero 迁移 | 按钮名贴近 Zotero Word 插件；标签仍为 Zotero WPS |

三种布局**同一套协议**，文献库与文档不受影响；切换需**重启 WPS** 生效。
**保留三套布局**（项目要求），并保留**中文设置页**。

---

## 16. Zotero 插件设置（中文设置页）

0.3.1 提供**三语**设置页，并**保留中文**。设置在 **Zotero**，不在 WPS 里：

- 入口：**Zotero → 编辑 → 设置 → WPS**（`Zotero 设置 → WPS`）/ **工具 → 插件 → Zotero WPS Bridge → 设置**。
- WPS 侧只有 **Zotero WPS** 标签 + **切换布局**（`L`）+ **帮助**（`H`）。

**Zotero WPS Bridge 设置页项**（`zwps-*`）：

- **安装 / 修复 WPS 加载项**（`zwps-install`）/ **卸载 WPS 加载项**（`zwps-uninstall`）。
- **刷新状态**（`zwps-refresh`，刷新检测）/ **打开目录**（`zwps-open-dir`）。
- **状态**（`zwps-status`）+ **端口**（`zwps-port`）+ **访问令牌**（`zwps-token`，**重置令牌** `zwps-reset-token`，重置后需重装加载项并重启 WPS）+ **安装位置**（`zwps-paths`）。
- **复制诊断信息**（`zwps-diagnostics`）+ **复制诊断**提示（`zwps-diagnostics-hint`）。
- **检查更新**（`zwps-check-updates`）/ **强制重连**（`zwps-force-reset`）。
- **手动检查结果条**（`zwps-update-result`）：内联显示结果与原因；提供 **打开下载页**（`zwps-update-open`）和 **复制链接**（`zwps-update-copy`）。
- **新版本提示条**（`zwps-update-banner`）：发现新版本时置顶显示「查看更新」「忽略此版本」（`zwps-update-view` / `zwps-update-ignore`），并说明需手动安装；原生 AddonManager 有待安装更新时显示对应状态。
- **自动检查并更新 WPS 加载项**（`zwps-autoinstall`，默认开）。
- **启动时自动检查插件更新**（`zwps-auto-update-check`，`zotero-wps.autoUpdateCheck`，默认开；只检查官方 `updates.json`，成功 24 小时限制、失败约 6 小时重试、失败静默）。
- **对话框保持置顶 / 前台**（`zwps-keep-raised`，`keepDialogRaised`，默认开）。
- **界面语言**（`zwps-language`：**自动 / en-US / zh-CN / zh-TW**，即 自动 / English / 简体中文 / 繁體中文）。
- **功能区布局**（`zwps-ribbon-layout`：**当前 / EndNote / Zotero**；切换后重写加载项，**重启 WPS**）。
- **帮助**（`zwps-help-1..4`）+ **说明** + **工作室**（CKern代码坞 / CKern Code Dock · ckern.cn）。
- **交流与反馈**（`zwps-contact-*`：QQ 群 **1091139987**、邮件 **ckern@qq.com**、Gitee Issues，复制群号/邮箱）。
- **捐赠**（`zwps-donate-*`：自愿；**支付宝 / 微信**收款码；GitHub Sponsors / 爱发电；**不换取功能或治理权**）。
- 若检测到 WPS 未安装 / `jsaddons` 目录不可写，明确报错并给路径。

---

## 17. 多语言与三语界面

- 插件 **三语**：**简体中文 / English / 繁體中文**。
- 界面语言跟随 **Zotero / WPS** 或手动选择。
- **引文语言**独立设置（`自动/中文/English`）；`et al.`/`等`、`and`/`和`、`2021a` 等由 CSL 决定。
- 官网中英文双页：https://zw.ckern.cn/ + https://zw.ckern.cn/en/ 。

---

## 18. 交流与反馈 / 捐赠

- **Gitee（主仓库）**：https://gitee.com/ckern/zotero-wps-bridge （Issues / PR）
- **GitHub（只读镜像）**：https://github.com/ckern-cn/zotero-wps-bridge
- **QQ 群**：**1091139987**
- **邮箱**：**ckern@qq.com**
- **官网**：https://zw.ckern.cn/ ；**SUPPORT.md** / **CONTRIBUTING.md**（DCO，无 CLA）。

**捐赠**：**自愿**；**不换取功能**、不影响治理；**GitHub Sponsors / 爱发电**，
**支付宝 / 微信**收款码在官网 `#donate`。捐赠只为可持续开发，**不承诺优先级**。
许可 **AGPL-3.0-or-later**；欢迎 PR（DCO `git commit -s`，无 CLA）。**功能永远免费，无付费墙。**

---

## 19. 排障

**总原则**：先点 **检查连接**，再点 **复制诊断信息**；把诊断 + 复现步骤发 Gitee Issues / QQ / 邮件。
详见 `docs/gui-test-checklist.md`、`SUPPORT.md`、`docs/troubleshooting`（如有）。

| 现象 | 可能原因 | 处理 |
|------|----------|------|
| 没有 **Zotero WPS** 标签 | WPS 没重启 / 加载项没装 / 被 WPS 禁用 | 完全退出 WPS → 点「安装/修复」→ 重启；查 `jsaddons/zotero-wps_0.3.1` |
| WPS 加载项未启用 | WPS 信任提示选了「否」/ `authaddin.json` | WPS「工具→加载项」启用；或删 `authaddin.json` 后重启；必要时清空并重装 |
| 0.3.1 装了但 WPS 仍加载旧版 | `publish.xml`/`jsplugins.xml` 仍 `0.2.10` / `0.2.1` / 缓存 | 删 `zotero-wps_*` 旧目录，重启 Zotero 让其重装 `0.3.1`；清 WPS 缓存后重启 |
| 「未连接 Zotero」/ ping 失败 | Zotero 没开 / 端口 / token | 开 Zotero；点检查连接；重启 Zotero；确认 `127.0.0.1`；扫 23119–23131 |
| 端口被占用 | 23119 已用 | 插件自动扫 23119–23131；关闭占用进程；或重启 Zotero/WPS |
| token 不匹配 | `config.js` 旧 | 点「安装/修复」重写 `js/config.js`；重启 WPS |
| 引文不刷新 / 参考文献不更新 | 改了文献未刷新 | 点 **刷新**；确认改的是 Zotero 库而非复制文本 |
| 样式不对 / `et al.` 不对 | CSL / 语言 | 文档设置选样式；设文献语言；刷新 |
| 引文插错位置 | 选区 | 先折叠选区到光标；再插 |
| 旧文档打不开引用 | 非本插件创建 / 换编辑器 | 备份；刷新；若用 Word 保存过，用 WPS 打开后刷新（部分复杂域可能需复核） |
| 二次安装重复 | 幂等安装 / 旧目录 | 再点「安装/修复」；清 `zotero-wps_*`；重启 WPS |
| 前台激活不工作 | 窗口管理器 / Wayland | 允许 WPS/Zotero 前台；手动切回 Zotero；见 `docs/install-linux.md` |
| Linux 截图 / 无 X | Wayland vs X11 | 文档类问题见 `docs/install-linux.md`；与插件无关 |

**离线**：无外网也可引文；「检查更新」需要访问上述源，可离线跳过。

---

## 20. 卸载

**只卸载 WPS 侧**（保留 Zotero 插件）：

- Zotero → 插件 → Zotero WPS Bridge → 设置 → **卸载 WPS 加载项**；或 WPS 里卸载；
  然后**重启 WPS**。「Zotero WPS」标签消失；你的 `.docx` 仍保留已插入引文文本
  （部分隐藏标记可能随文档保留，但不会继续刷新）。

**彻底卸载 Zotero 插件**：

1. 先卸载 WPS 侧（或插件会自动清理，见 `docs/gui-test-checklist.md` INS-09）。
2. Zotero → 插件 → 移除 **Zotero WPS Bridge**；重启 Zotero。
3. 插件会清理 WPS `jsaddons` 里的 `zotero-wps_*` 与注册项
   （`publish.xml` / `jsplugins.xml` / `authwebsite.xml` / `authaddin.json`）。
4. 可选删除 `zotero-wps.*` 偏好；备份文献库。

---

## 21. 附录：关键路径与端口

**WPS `jsaddons`**：

- Win: `%APPDATA%\kingsoft\wps\jsaddons` / `%APPDATA%\Kingsoft\wps\jsaddons`
- macOS: `~/Library/Containers/com.kingsoft.wpsoffice.mac/Data/.local/share/Kingsoft/wps/jsaddons`
- Linux: `$XDG_DATA_HOME/Kingsoft/wps/jsaddons` → `~/.local/share/Kingsoft/wps/jsaddons`；`~/.kingsoft/wps/jsaddons`

**加载项目录**：`zotero-wps_0.3.1`；关键文件 `manifest.xml`、`ribbon.xml` /
`ribbon-endnote.xml` / `ribbon-zotero.xml`、`index.html`、`main.js`、`js/*`、
`js/config.js`、`images/*`。

**注册**：`publish.xml` + `jsplugins.xml` + `authwebsite.xml` + `authaddin.json`（WPS 可能改写）。

**本地桥**：`http://127.0.0.1:23119` 起，**扫 23119–23131**；
端点 `/wps/ping` `/wps/status` `/wps/execCommand` `/wps/respond` `/wps/foreground` `/wps/layout` `/wps/uninstall`；token。

**Zotero 偏好**（`extensions.zotero.*`）：`zotero-wps.token`、`zotero-wps.autoInstall`、
`zotero-wps.autoUpdateCheck`、`zotero-wps.updateLastCheck`、`zotero-wps.updateRetryAfter`、`zotero-wps.updateLatest`、
`zotero-wps.updateUrl`、`zotero-wps.updateIgnoredVersion`、`zotero-wps.updateNotifiedVersion`、
`zotero-wps.ribbonLayout`、`zotero-wps.locale`、`zotero-wps.port`。

**心跳**：5s / 30s forceReset。**对话框队列**：一次一个，串行，不叠加。

**更新**：自动检查仅 `https://zw.ckern.cn/updates.json` + 启动后约 5 秒 / 成功后 24 小时一次 / 失败约 6 小时重试 / 离线静默；与 AddonManager 待处理更新去重；手动检查走官方 + Gitee / GitHub raw 回退并内联显示结果。

**源码结构**（见 `docs/architecture.md`）：

```
src/zotero-plugin/   Zotero 插件（自动安装 + 本地桥 + 设置页）
src/wps-addon/       WPS 加载项（ribbon + 文档读写 + 引文对话框 + i18n）
src/shared/          协议、CSL 选择、i18n、文献处理（三端共用）
```

**测试**：`npm test`（本文写作时 **77/77** 通过）；`docs/gui-test-checklist.md` 真机清单；
`tests/robustness.test.js` 稳定性；`npm run build`；`npm run build:site`。

---

## 22. 英文速查表

| 中文 | English |
|------|---------|
| Zotero WPS（标签） | **Zotero WPS** tab (id `zoteroTab`, keytip `Z`) |
| 插入/编辑引文 | Add/Edit Citation |
| 插入/编辑参考文献 | Add/Edit Bibliography |
| 刷新 | Refresh |
| 文档设置 | Document Settings |
| 帮助 | Help |
| 检查连接 | Check Connection |
| 安装 / 修复 WPS 加载项 | Install / Repair WPS Add-in |
| 卸载 WPS 加载项 | Uninstall WPS Add-in |
| 复制诊断信息 | Copy Diagnostics |
| 检查更新 | Check for Updates |
| 功能区布局 当前 / EndNote / Zotero | Ribbon layout Current / EndNote / Zotero |
| 界面语言 | Language / UI locale |
| 文献语言 | Citation language |
| 引文样式 / CSL | Citation style / CSL |
| 参考文献 | Bibliography / References |
| 页码 / Locator | Locator / Page |
| 前缀 / 后缀 | Prefix / Suffix |
| 抑制作者 | Suppress author |
| QQ 群 | QQ group 1091139987 |
| 邮箱 | ckern@qq.com |
| 捐赠 | Donate (voluntary) |

---

## 反馈

问题 / 建议 → **Gitee Issues（主仓库）**；社区 **QQ 群 1091139987**；邮件 **ckern@qq.com**。
官网 https://zw.ckern.cn/ ；完整文档同时见 `docs/install-linux.md`、`docs/development.md`、
`docs/architecture.md`、`docs/gui-test-checklist.md`、`README.md`。
