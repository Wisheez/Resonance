# Resonance

**你主持讨论，Codex 和 Antigravity 各自回答。** 把两份独立意见放在同一个项目里，逐轮追问、比较证据，决定下次讨论应该记住什么。

[下载 Windows x64 版](https://github.com/Wisheez/Resonance/releases/latest) · [English](README.en.md) · [从源码构建](#从源码构建) · [贡献指南](CONTRIBUTING.md) · [MIT](LICENSE)

![项目概览和两位成员的独立回答](docs/overview.png)

> 截图使用模拟数据。Resonance 是独立的社区项目，界面语言为简体中文。

## 三分钟开始

1. 在 [Releases](https://github.com/Wisheez/Resonance/releases) 选择 `Resonance-3.0.0-win-x64.zip`。完整解压到可写的本地目录，双击 `Resonance.exe`。请保留同目录下的所有文件。GitHub 自动提供的 **Source code** 是源码，需自行构建。
2. 在 Windows 11 x64 上准备好 Microsoft Edge WebView2 Runtime 和 .NET Framework 4.8。程序包自带私有 Node.js 和文档运行环境。**双 AI 讨论还需要你自行安装并登录 Codex CLI 和 Antigravity CLI**，对应的可执行文件为 `codex.exe` 和 `agy.exe`。在侧栏点击成员可检查程序路径。检测到程序不代表账号或模型可用。
3. 先试一次不关联文件夹的独立讨论。例如，输入「两种测量方法给出了不同结果。请各自提出一个最值得优先排查的原因，说明怎么验证。」点击向上箭头，或按 Ctrl + Enter。
4. 默认首轮为两位成员同时独立回答。之后可输入自己的意见、点名 `@Codex` 或 `@Antigravity`，也可点击「继续一轮」。双方依次接续，下一轮交换顺序。默认每轮结束后等待主持人。

## 三个值得先试的操作

| 想做什么 | 操作 |
| --- | --- |
| 把今天的进展留到下一次 | 在项目中打开「研究面板 → 阶段交接」，核对讨论摘录，补充证据和下一步，确认后写入。 |
| 核实一条建议依据了什么 | 在「上下文」选择成员与轮次，核对送入模型的记忆、历史发言和附件清单。清单不能证明模型读完了资料。 |
| 让两位成员互相质疑 | 在「主持人模式」选择学术辩论，设定双方视角。非主持人模式可明确选择 1–5 轮，轮间有 10 秒可暂停或准备插话。 |

<details>
<summary>查看记忆与讨论模式</summary>

![上下文与项目记忆](docs/context.png)
![讨论角色和续轮设置](docs/modes.png)
</details>

## 项目和上下文

- **项目按本地实际目录隔离。** 可直接选择已克隆的 Git 仓库。Git 面板显示本地分支、提交和已知的上游差异，不自动拉取、提交或推送。
- **只继承主持人确认且已启用的项目记忆。** 先选置顶条目，再按近期保存顺序选取。记忆预算为 3,900 个字符，超出剩余空间的条目整条跳过。较长的本场聊天可能节选。关闭继承不会撤回之前的对话。
- **旧对话可创建项目副本。** 在独立讨论里选择「更多 → 在项目中继续讨论」，核对目录后建立副本。原件保留。侧栏的「调整分组」仅改变显示位置。
- **按需查看资料。** 支持目录浏览、图像与有限文本预览。PDF 仅尝试前两页的可提取文本，Excel 仅预览首张工作表。资料摘录入库前请核对来源。可导出 Markdown 或 Word 讨论纪要。
- **讨论和任务分开。** 讨论使用受限的 CLI 参数。任务协作需要另行批准本轮执行。批准后 Codex 可以写入所选项目，Antigravity 负责复核。停止不会撤销已写入的文件。

## 隐私与限制

Resonance 通过本机命令行客户端发起独立调用，不接管已打开的聊天窗口。历史、记忆及界面偏好保存在当前用户的 `%LOCALAPPDATA%\DuoDesk` 和 WebView 配置中，未另行加密。同一 Windows 账户下的副本可能共用历史。移动程序目录不会搬走数据。

提交问题、附件和启用的记忆会向相应模型服务传递内容，可能消耗额度。模型可能调用可用工具。程序的权限参数不能替代操作系统隔离。只选择可信目录，不输入密钥、个人隐私或不允许发送的材料。主动刷新模型列表会查询 Antigravity CLI，公开 DOI 登记核对需明确勾选。[安全说明](SECURITY.md)

## 从源码构建

需要 Windows x64、PowerShell 7 和 .NET Framework 4.8 自带的 C# 编译器。首次构建从 NuGet、Node.js、Python 与 PyPI 获取固定版本的依赖，并核对 SHA-256。无需安装 Office。

```powershell
git clone https://github.com/Wisheez/Resonance.git
cd Resonance
./build.ps1 -Package
./Resonance.exe
```

生成的可分发压缩包和校验文件在 `dist/`。缓存齐全后可运行 `./build.ps1 -Offline -Package`。普通运行不依赖系统安装的 Node.js 或 Python。开发、测试需要 Git、Node.js 24.16+ 和 Microsoft Edge，详见[贡献指南](CONTRIBUTING.md)。

## 许可

原创代码使用 [MIT 许可证](LICENSE)。随附及构建时下载的依赖沿用各自许可，见 [第三方说明](THIRD_PARTY.md)。Codex、Antigravity 及其模型服务不随包分发。
