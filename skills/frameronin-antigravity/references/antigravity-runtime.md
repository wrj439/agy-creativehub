# Antigravity 运行环境

通过当前会话的工具能力判断哪些步骤可执行。桌面应用、IDE 和 CLI 的浏览器、终端、文件查看与下载能力可能不同。

- **脚本**：在已授权的本地环境确认 Python 3.10+，用同一解释器运行 `python -c "import PIL"`，再运行 `python scripts/frameronin.py --help`。在技能目录执行，或使用随包脚本的绝对路径。这些检查无需 API Key。安装缺失依赖前沿用当前环境的权限设置。
- **网页**：打开用户指定部署或 FrameRonin 官网，使用当前会话可用的浏览器工具操作页面和获取下载。缺少浏览器能力时，继续能独立完成的脚本、本地准备或结果整理，说明余下的网页步骤。
- **视觉检查**：用当前可用的图像查看器打开编号预览、PNG 或 GIF。涉及转身选帧时，在收费提交前确认能实际看图。无法内嵌时提供用户可打开的文件位置；没有看过画面时如实报告检查范围。

脚本沿用已保存的 FrameRonin 专用配置。需要配置且本机支持图形窗口时，从已确认的技能目录运行 `python scripts/frameronin.py configure`，让用户在弹窗填写 FrameRonin 代充 API Key。Windows 也可双击 `configure-api.cmd`。无图形桌面时，由用户通过当前环境的凭证设置提供 `FRAMERONIN_API_KEY`，或为网页流程使用 FrameRonin 站内设置。Antigravity 的登录凭证与 FrameRonin 代充 Key 分别使用。
