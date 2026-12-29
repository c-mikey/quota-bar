# 安装与使用

## 环境

- Windows 10 / 11
- Node.js 22 或更新版本
- 本机已有 T3 Code 的额度缓存（默认 `%USERPROFILE%\.t3\caches`）

## 安装

```powershell
git clone https://github.com/c-mikey/quota-bar.git
cd quota-bar
npm.cmd install
```

## 启动

```powershell
npm.cmd start
```

可选环境变量：

- `T3_QUOTA_CACHE_DIR`：额度缓存目录。不设置时使用 `%USERPROFILE%\.t3\caches`。

## 开机启动（可选）

把启动快捷方式放到「启动」文件夹，或用任务计划程序在登录时运行：

```powershell
npm.cmd start
```

工作目录设为本仓库根目录。

## 退出

在任务栏额度栏上，按产品提供的退出方式关闭进程；或在任务管理器结束对应的 Electron 进程。

## 测试

```powershell
npm.cmd test
```
