# Serial Protocol

STM32 固件通过 USART1 持续输出 ADC 采样数据。Web 上位机和旧 Python 上位机使用同一份协议解析逻辑。

## Frame Format

数据流没有额外帧头，每个采样点固定 2 字节：

```text
byte0 = ADC value low byte
byte1 = ADC value high byte
value = byte0 | (byte1 << 8)
```

`value` 是 little-endian `uint16_t`，当前 ADC 有效范围为 0 到 4095。

## Voltage Conversion

```text
voltage = value / 4096.0 * 3.3
audio = (voltage - 1.65) / 1.65
```

`voltage` 用于波形显示，`audio` 用于播放和 WAV 导出。

## Current Firmware Defaults

- USART1 baud rate: 230400 bps
- Sample rate from current TIM1 source: 4000 Hz
- ADC input: PA2 / ADC_IN2
- Output order: continuous little-endian 16-bit samples

The Web app keeps 230400 bps and 4000 Hz as defaults to match the current C source.
