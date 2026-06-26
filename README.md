# STM32 Audio Collect

STM32 Audio Collect 是一个基于 STM32F030C6T6 的音频采集实验项目。固件通过 ADC + DMA 采集模拟音频电压，并通过 USART DMA 连续发送 16-bit 采样值；上位机提供实时波形、FFT 主频测量、播放和 WAV 导出。

## 项目结构

```text
.
├── docs/                       # GitHub Pages Web 上位机
├── firmware/                   # STM32CubeMX / Keil MDK 工程
├── tools/python/               # 保留的旧 Python 上位机脚本
├── .github/workflows/          # GitHub Pages 部署 workflow
├── README.md
├── LICENSE
└── requirements.txt
```

## Web 上位机

GitHub Pages 版本位于 `docs/`，使用浏览器 Web Serial API 直接连接串口，不需要安装桌面 GUI 依赖。主要功能：

- 串口连接和实时 ADC 电压波形显示
- 支持 115200 / 230400 / 460800 bps
- 支持 4000 Hz 到 48000 Hz 采样率标定
- FFT 主频测量
- 浏览器播放采集数据
- 导出 16-bit PCM WAV 文件

Web Serial 需要 Chromium 系浏览器，例如 Chrome 或 Edge，并且页面需要通过 HTTPS 或 localhost 访问。

本地预览：

```powershell
npm run serve:docs
```

然后访问 `http://127.0.0.1:4173/`。

## 旧 Python 上位机

旧脚本已保留在：

```text
tools/python/stm_32_audio_pc_tool_uint8_fft.py
```

它仍然使用 PyQt5、pyserial、pyqtgraph、NumPy、SciPy 和 sounddevice。安装依赖后可继续运行：

```powershell
pip install -r requirements.txt
python tools/python/stm_32_audio_pc_tool_uint8_fft.py
```

## 固件参数

当前固件源码中的关键参数：

- MCU: STM32F030C6T6
- ADC: ADC1 CH2 / PA2, 12-bit, 外部触发
- UART: USART1 / PA9 TX / PA10 RX
- UART 源码默认波特率: 230400 bps
- DMA: ADC DMA circular, USART1 TX DMA normal
- TIM1 触发频率: `48 MHz / (40 * 300) = 4000 Hz`
- 串口数据格式: little-endian `uint16_t`, 每个采样点 2 字节

如果使用 STM32CubeMX 重新生成工程，请同步检查 `.ioc`、`Core/Src/usart.c` 和 `Core/Src/tim.c` 中的波特率与定时器参数。

## GitHub Pages 部署

仓库推送到 GitHub 后，`.github/workflows/pages.yml` 会在 `main` 分支更新时上传 `docs/` 并部署 Pages。若仓库尚未开启 Pages，请在 GitHub 仓库的 Settings -> Pages 中选择 GitHub Actions 作为发布源。

## License

本项目代码默认使用 MIT License。`firmware/` 内 ST/CMSIS/HAL 等第三方文件仍遵循其原始许可证。
