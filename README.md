# STM32 Audio Collect

这是一个 STM32 音频采集项目，包含 STM32 固件、PCB 工程、旧版 Python 上位机，以及可部署到 GitHub Pages 的 Web 串口音频采集工具。

Web 工具本身做成了通用串口采集界面：只要设备连续输出 little-endian `uint16` 采样流，就可以用它显示波形、测量主频、播放采集数据并导出 WAV。本仓库中的 STM32 固件是这个协议的一套实现。

## 运行效果

旧版 Python 上位机实测：

![Python desktop tool demo](docs/assets/images/python-tool-demo.jpg)

硬件实物板：

![Assembled PCB](docs/assets/images/assembled-pcb.png)

## 项目结构

```text
.
├── docs/                       # GitHub Pages Web 上位机
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   └── assets/images/          # README 和文档图片
├── firmware/                   # STM32CubeMX / Keil MDK 固件工程
├── hardware/pcb/               # PCB 工程文件
├── tools/python/               # 保留的旧 Python 上位机脚本
├── scripts/                    # 本地预览辅助脚本
├── .github/workflows/          # GitHub Pages 自动部署
├── requirements.txt
└── README.md
```

## Web 上位机

Web 上位机位于 `docs/`，不需要后端，也不需要安装桌面 GUI 依赖。部署到 GitHub Pages 后，可以直接在浏览器里连接串口。

主要功能：

- 通过 Web Serial API 连接串口
- 按 `uint16` little-endian 连续采样流解析数据
- 将 ADC 原始值换算为 0 到 3.3 V 电压波形
- 实时显示样本数、峰峰值和接收速率
- 支持 1024 / 2048 / 4096 / 8192 点 FFT 主频测量
- 使用浏览器音频接口播放采集结果
- 导出 16-bit PCM WAV 文件

浏览器要求：

- Chrome、Edge 等 Chromium 系浏览器
- 页面需要通过 HTTPS 或 localhost 访问
- 首次连接时需要在浏览器弹窗中授权串口

本地预览：

```powershell
npm run serve:docs
```

然后访问：

```text
http://127.0.0.1:4173/
```

## Web 数据处理逻辑

Web 工具默认把每 2 个字节解析为一个小端 `uint16`：

```text
value = low_byte | (high_byte << 8)
voltage = value / 4096.0 * 3.3
audio = (voltage - 1.65) / 1.65
```

其中：

- `voltage` 用于波形、峰峰值和频谱分析
- `audio` 用于浏览器播放和 WAV 导出
- 采样率选择项只用于横向标定、FFT 频率换算和 WAV 文件头，不会改变下位机真实采样速度

如果换用其他下位机，只要保持连续输出 `uint16` 小端采样流即可复用这个 Web 工具。

## STM32 固件

固件工程在：

```text
firmware/STM32F0_usart_change_dma_uint8_i2c/
```

当前源码中的关键配置：

- MCU: STM32F030C6T6
- ADC 输入: PA2 / ADC_IN2
- ADC 分辨率: 12-bit
- ADC 触发: TIM1 TRGO
- USART: USART1, PA9 TX, PA10 RX
- `Core/Src/usart.c` 当前波特率: 230400 bps
- `Core/Src/tim.c` 当前 TIM1 参数: Prescaler = 39, Period = 299
- 在 48 MHz 定时器时钟下，采样触发约为 `48 MHz / (40 * 300) = 4000 Hz`
- DMA: ADC circular buffer, USART1 TX DMA normal transfer

主循环逻辑：

1. TIM1 周期触发 ADC 采样。
2. ADC DMA 使用双半区缓冲。
3. 半满或全满回调设置 `ready_to_send`。
4. 主循环通过 USART1 DMA 发送当前缓冲区中的 `uint16_t` 原始 ADC 值。

如果用 STM32CubeMX 重新生成工程，请同步检查 `.ioc`、`Core/Src/usart.c` 和 `Core/Src/tim.c`，避免 CubeMX 配置和当前源码参数不一致。

## 旧 Python 上位机

原来的 Python 脚本已保留在：

```text
tools/python/stm_32_audio_pc_tool_uint8_fft.py
```

它提供串口连接、波形显示、FFT 主频测量、播放和 WAV 保存功能。安装依赖后运行：

```powershell
pip install -r requirements.txt
python tools/python/stm_32_audio_pc_tool_uint8_fft.py
```

依赖列表在 `requirements.txt`：

- PyQt5
- pyserial
- pyqtgraph
- numpy
- scipy
- sounddevice

## PCB 工程

PCB 文件放在：

```text
hardware/pcb/KCSJ2025-3.PcbDoc
```

该文件是 Altium Designer PCB 工程文件。硬件实物图已放在 README 的运行效果部分。

## GitHub Pages 部署

仓库推送到 GitHub 后，`.github/workflows/pages.yml` 会在 `main` 分支更新时自动上传 `docs/` 并部署 GitHub Pages。

如果仓库还没有开启 Pages，请在 GitHub 仓库 Settings -> Pages 中选择 GitHub Actions 作为发布源。

## License

本项目代码默认使用 MIT License。`firmware/` 中 ST/CMSIS/HAL 等第三方文件仍遵循其原始许可证。
