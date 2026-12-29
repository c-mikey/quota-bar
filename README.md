# 额度栏

**独立的 Windows 任务栏额度显示。** 把 T3 Code 已经写在本机的额度，显示在托盘左侧。不修改 T3 Code，也不替换 `server.asar`。

仓库：https://github.com/c-mikey/quota-bar

![额度栏停靠在托盘左侧](docs/showcase/hero-overview.jpg)

<p align="center">
  <img src="docs/showcase/hero-popup.jpg" alt="点击额度栏打开额度详情" width="49%">
  <img src="docs/showcase/hero-drag.jpg" alt="拖出额度栏后出现吸附虚线框" width="49%">
</p>

## 它做什么

- 停靠在任务栏托盘、输入法和时钟左侧，不盖住这些图标。
- 停靠时背景透明，颜色跟着任务栏；任务栏较矮时上下留边，圆环完整落在栏内。
- 每个提供方一组双环：外圈是 **7D** 周额度，内圈是 **5H**。只有周额度时，只画外圈。
- 左侧图例只出现一次：青点是 7D，品红点是 5H（方案 C：7D `#22d3ee→#3b82f6`，5H `#e879f9→#8b5cf6`）。
- 点击额度栏打开「额度详情 · 剩余」。弹窗是略透明的磨砂深色面板，列在任务栏上方。
- 详情里的进度条约 8px、两端圆角，带从右向左的火焰暗流（右密左疏，没有终点球）。有重置时间时，用小圆点标出这一窗口还剩多少时间。
- 从左侧把手可以把额度栏拖出任务栏。拖动时，原来的停靠位置会出现虚线框。靠近后松手会吸回任务栏，否则留在栏外。
- 若托盘左侧已被其他任务栏窗口占用，额度栏会挪到旁边，避免重叠。

## 怎么看

彩色圆环和彩色进度条表示**剩余**额度，不是已用额度。

## 运行

需要 Windows，以及 Node.js 22 或更新版本。T3 Code 需要已经在本机留下额度缓存。

```powershell
git clone https://github.com/c-mikey/quota-bar.git
cd quota-bar
npm.cmd install
npm.cmd start
```

默认读取 `%USERPROFILE%\.t3\caches`。如果缓存不在这里，先设置 `T3_QUOTA_CACHE_DIR` 再启动。

详细步骤见 [安装与使用](INSTALL.md)。

## 数据从哪里来

程序只读 T3 Code 的本地缓存文件，大约每 2 秒检查一次变化。它不登录账号，不向提供方请求额度，也不会在没有数据时补一个示例。

当前实机上能看到的是 **Antigravity** 和 **Codex**。读取逻辑按缓存内容判断，不限定这两个名字。

## 许可

本产品代码按 [MIT](LICENSE) 发布。它读取 T3 Code 写在本机的缓存，不代表 T3 Code 或各模型提供方的官方发行。
