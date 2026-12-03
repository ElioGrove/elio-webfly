# WebFly - AI 网页助手

一个轻量、顺手的 Chrome 侧边栏 AI 扩展，深度适配 **DeepSeek** 与 **通义千问 (Qwen / DashScope)** 等 OpenAI 兼容模型，支持网页上下文问答、一键总结、翻译、深度解读与 Mermaid 可视化图表。

![Version](https://img.shields.io/badge/version-2.0.0-blue)
![License](https://img.shields.io/badge/license-MIT-green)

## ✨ 核心特性

- 🌟 **DeepSeek & 通义千问深度适配**
  - 原生兼容 **Qwen 3.8 / 3.7 / 3.5 / QwQ** 与 **DeepSeek (`deepseek-chat` / `deepseek-reasoner`)**
  - 自动处理 DashScope `enable_thinking` 参数与流式/非流式规则，不兼容参数自动降级重试
  - 支持 **深度思考过程折叠展示**（分离 `reasoning_content` / `<think>` 与正文，不污染最终结果与 Mermaid 图表）
  - 支持在配置页 **一键测试连接** 与 **拉取账号可用模型列表**
- ⚡ **一键快捷切换模型**
  - 侧边栏顶部随时切换提供商（如 DeepSeek ↔ 通义千问）及常用模型
  - Qwen 混合推理模型支持输入框左下角一键开关 **深度思考**
- 💬 **更稳更顺手的对话体验**
  - 自动关联当前网页正文进行自由追问，可随时暂停/重新关联或刷新提取
  - 支持 **停止生成（保留已输出内容）**、**单条重试/重新生成**、空闲超时保护与中文输入法回车防误触
  - 支持右键选中网页文字直接调用 **解释 / 翻译 / 总结**
- 📊 **优雅的 Markdown 与 Mermaid 渲染**
  - 完整的代码块语言标签与一键复制按钮
  - Mermaid 图表自适应浅色/深色主题，支持 **放大预览、复制源码、下载 SVG**
- 🌐 **智能正文提取与本地历史管理**
  - 多候选容器评分 + 隐藏元素过滤，保留标题层级、列表、表格与代码块
  - 按页面 URL（自动忽略页内锚点）保存历史记录，内置 LRU 自动淘汰防止超出存储配额
- 🎨 **主题与偏好控制**
  - 支持跟随系统 / 浅色 / 深色三种主题切换，可配置单页正文发送上限

## 📦 安装

### 从源码加载

1. 克隆仓库
```bash
git clone https://github.com/ElioGrove/elio-webfly.git
cd elio-webfly
```

2. 在 Chrome 中加载扩展
   - 打开 `chrome://extensions/`
   - 开启右上角 **开发者模式**
   - 点击 **加载已解压的扩展程序**
   - 选择本项目目录

## 🚀 快速配置（DeepSeek / 通义千问）

1. 点击浏览器工具栏的 WebFly 图标打开侧边栏
2. 点击左上角模型胶囊或右上角 ⚙️ 设置按钮
3. 添加模型提供商：
   - **DeepSeek**：Base URL 默认 `https://api.deepseek.com/v1`，推荐模型 `deepseek-chat` 或 `deepseek-reasoner`
   - **通义千问 (Qwen)**：Base URL 支持一键切换中国内地（北京）或国际（新加坡）端点，推荐填完整模型 ID（如 `qwen3.8-plus`、`qwen3.8-flash`、`qwen3.8-max`、`qwen-plus`）
4. 可点击 **获取可用模型** 拉取账号支持的完整模型列表，并点击 **测试连接** 验证配置
5. 保存后即可开始使用

## 📝 支持的 AI 提供商

| 提供商 | 默认 Base URL | 推荐模型示例 |
|--------|---------------|--------------|
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat`, `deepseek-reasoner` |
| 通义千问 (Qwen) | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen3.8-plus`, `qwen3.8-flash`, `qwen3.8-max`, `qwen-plus` |
| OpenAI | `https://api.openai.com/v1` | `gpt-5.1-mini`, `gpt-4.1-mini`, `gpt-4o-mini` |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-2.5-flash`, `gemini-2.5-pro` |
| OpenRouter | `https://openrouter.ai/api/v1` | `deepseek/deepseek-chat`, `qwen/qwen3-235b-a22b` |
| 自定义 | 任意 OpenAI 兼容地址 | 用户自定义 |

## 🧪 本地测试

项目包含基于 Node.js 内置测试运行器的单元测试（无需安装第三方依赖）：

```bash
node --test tests/api-and-storage.test.js
```

## 🔒 隐私安全

- ✅ API Key、模型配置和对话历史仅保存在本地浏览器 `chrome.storage.local`
- ✅ 网页内容仅在你主动提问或触发快捷操作时发送给你配置的模型接口
- ✅ 渲染层采用严格 HTML / SVG 白名单清理，防止 XSS 风险

## 📖 项目结构

```
elio-webfly/
├── manifest.json                 # Manifest V3 扩展配置
├── icons/                        # 扩展图标资源
├── background/
│   └── service-worker.js         # 后台服务、右键菜单与智能正文提取
├── sidepanel/
│   ├── index.html                # 侧边栏主界面与设置弹窗
│   ├── styles.css                # 浅色/深色主题与 Markdown 排版样式
│   ├── app.js                    # 应用控制、设置管理、连接测试与主题切换
│   ├── components/
│   │   ├── chat.js               # 流式对话、思考折叠、停止/重试、模型快切
│   │   └── quick-actions.js      # 快捷操作按钮栏
│   └── lib/
│       ├── api.js                # OpenAI 兼容 API（DeepSeek / Qwen 深度适配）
│       ├── storage.js            # 存储封装与历史记录 LRU 淘汰
│       ├── markdown.js           # Markdown/代码块/Mermaid 渲染与安全清理
│       ├── marked.min.js
│       └── mermaid.min.js
└── tests/
    └── api-and-storage.test.js   # 自动化单元测试
```

## 📄 License

MIT License

## 👨‍💻 作者

[@ElioGrove](https://github.com/ElioGrove)
