# 无线设备电量软件

Windows 10 / 11 x64 的托盘电量工具。鼠标和耳机各有一个图标，单击查看电量，拖动浮动胶囊把读数留在桌面。

**[下载便携版](https://github.com/3SongS3-code/WirelessDeviceBatteryMonitor/releases/latest/download/BatteryWidget-win-x64.zip)**　·　[SHA-256 校验](https://github.com/3SongS3-code/WirelessDeviceBatteryMonitor/releases/latest/download/SHA256SUMS.txt)　·　[全部版本](https://github.com/3SongS3-code/WirelessDeviceBatteryMonitor/releases)　·　[报告问题](https://github.com/3SongS3-code/WirelessDeviceBatteryMonitor/issues)

![电量主面板](preview/flyout-card.png) ![样式与设置](preview/settings.png)

![可拖动悬浮胶囊](preview/capsule-bar.png)

以上使用演示数据。雾面玻璃与深色模式共用一个开关，主面板、设置和胶囊同步切换。

## 先看兼容性

| 2.4 GHz 无线设备 | USB 接收器 VID:PID |
| --- | --- |
| Razer DeathAdder V3 Pro · 雷蛇炼狱蝰蛇 V3 专业版 | `1532:00C3` |
| HyperX Cloud III Wireless · 飓风 3 无线版 | `03F0:05B7` |

任一设备均可独立使用。其他接收器、蓝牙和有线模式暂未适配。可在设备管理器的“属性 → 详细信息 → 硬件 ID”中核对。休眠或没有有效响应时，灰色数字可能是上次读数，不能作为实时值。

## 给豆包工作的一句话

在电脑版切换到豆包工作，选择本机操作环境，复制以下内容。下载、解压和启动需要相应权限，按实际提示确认。

> 请从 https://github.com/3SongS3-code/WirelessDeviceBatteryMonitor/releases/latest 下载 BatteryWidget-win-x64.zip 和 SHA256SUMS.txt，核对 SHA-256 一致后完整解压到当前用户的本地应用目录，不覆盖已有文件，给 BatteryWidget.exe 创建桌面快捷方式并启动；若校验失败或系统拦截，请停止并告诉我原因。

## 手动安装

1. 下载上面的 ZIP 和 SHA256SUMS.txt。请勿选择 Source code。
2. 在下载目录用 PowerShell 执行 `Get-FileHash .\BatteryWidget-win-x64.zip -Algorithm SHA256`，与校验文件核对。
3. 将整个文件夹解压到可写位置，双击 **BatteryWidget.exe**。无需 Node.js。未签名，遇安全拦截时请核实来源，勿关闭防护。
4. 单击任务栏右侧图标，齿轮进入设置。可选液面方块、方块＋数字、苹果圆环、iOS 电池。右键可刷新、归位或退出。详细图文说明见解压目录的 **GUIDE.html**。

## 隐私和卸载

- 每约 4 秒向上述接收器查询电量。应用没有遥测和联网更新。
- 雾面玻璃默认开启。打开面板、显示或移动胶囊等时刻，Electron 在本机获取屏幕缩略图，仅把窗口后方的裁剪区域用于虚化。应用不写出或上传截图。在设置中关闭「雾面玻璃 · 面板和胶囊」可停止取景。
- 配置、运行缓存位于程序旁的 Data 文件夹。开机自动启动默认关闭。卸载前先关闭自启，退出程序，删除文件夹和快捷方式。升级时可迁移 Data/config-v2.json。
- 若遇问题，请提供软件版本、设备型号和 VID/PID，勿上传 Data 或完整硬件序列号。

## 从源码构建

使用 Windows x64 和 Node.js 24（含 npm），在项目根目录执行：

```powershell
npm ci
npm test
npm start
# 退出应用后生成便携版
npm run portable
```

打包脚本使用 Windows 自带的 tar.exe。产物位于 dist。Electron 45.4.1 和 node-hid 3.4.0 已锁定。首次构建需要网络。运行 `npx electron . --preview` 可用模拟读数生成示意图，不采集桌面背景。

## 许可

[MIT](LICENSE)。分发包保留 Electron、Chromium、node-hid、HIDAPI 与 pkg-prebuilds 的许可文件。本项目与所列硬件厂商及豆包无隶属关系。
