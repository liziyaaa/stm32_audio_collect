import sys
import serial
import threading
import numpy as np
import sounddevice as sd
import scipy.fftpack as fftpack
import scipy.io.wavfile as wavfile
from PyQt5.QtWidgets import (
    QApplication, QWidget, QPushButton, QVBoxLayout, QHBoxLayout,
    QFileDialog, QLabel, QComboBox, QStatusBar, QMessageBox
)
from PyQt5.QtCore import QTimer, Qt
import pyqtgraph as pg
from scipy.signal import butter, lfilter

class SerialAudioVisualizer(QWidget):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("🎵 STM32 音频信号可视化")
        self.resize(900, 600)
        self.setStyleSheet("""
            QWidget {
                background-color: #1e1e2f;
                color: #cfd8dc;
                font-family: "Segoe UI", Tahoma, Geneva, Verdana, sans-serif;
                font-size: 12pt;
            }
            QComboBox, QPushButton {
                background-color: #32344d;
                border-radius: 6px;
                padding: 6px 12px;
                color: #cfd8dc;
            }
            QComboBox:hover, QPushButton:hover {
                background-color: #3e405a;
            }
            QPushButton:pressed {
                background-color: #5a5c7a;
            }
            QLabel {
                font-weight: bold;
            }
        """)

        self.serial_port = None
        self.data_buffer = []
        self.max_points = 1125000
        self.read_thread = None
        self.read_thread_running = False

        # FFT相关变量
        self.fft_points = 1024
        self.fft_buffer = []
        self.fft_acquiring = False

        self.init_ui()

        self.timer = QTimer()
        self.timer.timeout.connect(self.update_plot)
        self.timer.start(20)  # 50 FPS

    def init_ui(self):
        main_layout = QVBoxLayout()
        main_layout.setContentsMargins(12, 12, 12, 12)
        main_layout.setSpacing(12)

        # 顶部设置栏
        top_layout = QHBoxLayout()
        top_layout.setSpacing(15)

        # 串口选择
        top_layout.addWidget(QLabel("串口:"))
        self.port_combo = QComboBox()
        top_layout.addWidget(self.port_combo)

        # 波特率选择
        top_layout.addWidget(QLabel("波特率:"))
        self.baud_combo = QComboBox()
        self.baud_combo.addItems(["9600", "19200", "38400", "57600", "115200", "230400", "460800"])
        self.baud_combo.setCurrentText("115200")
        top_layout.addWidget(self.baud_combo)

        # 采样率选择
        top_layout.addWidget(QLabel("采样率(Hz):"))
        self.samplerate_combo = QComboBox()
        self.samplerate_combo.addItems(["4000","8000", "16000", "32000", "44100", "48000"])
        self.samplerate_combo.setCurrentText("8000")
        top_layout.addWidget(self.samplerate_combo)

        # 连接/断开 按钮
        self.connect_button = QPushButton("连接")
        self.connect_button.clicked.connect(self.toggle_connection)
        top_layout.addWidget(self.connect_button)

        # 刷新串口按钮
        self.refresh_button = QPushButton("刷新端口")
        self.refresh_button.clicked.connect(self.refresh_ports)
        top_layout.addWidget(self.refresh_button)

        main_layout.addLayout(top_layout)

        # FFT设置区
        fft_layout = QHBoxLayout()
        fft_layout.setSpacing(15)

        fft_layout.addWidget(QLabel("FFT样点数:"))
        self.fft_points_combo = QComboBox()
        self.fft_points_combo.addItems(["1024", "2048", "4096", "8192"])
        self.fft_points_combo.setCurrentText("1024")
        self.fft_points_combo.currentTextChanged.connect(self.set_fft_points)
        fft_layout.addWidget(self.fft_points_combo)

        self.fft_start_button = QPushButton("开始测频")
        self.fft_start_button.clicked.connect(self.start_fft_measurement)
        fft_layout.addWidget(self.fft_start_button)

        self.fft_result_label = QLabel("主频: -- Hz")
        fft_layout.addWidget(self.fft_result_label)

        fft_layout.addStretch()
        main_layout.addLayout(fft_layout)

        # 中间绘图区域
        self.plot_widget = pg.PlotWidget(title="电压波形（单位：V）")
        self.plot_widget.setBackground("#ffffff")
        self.plot = self.plot_widget.plot(pen=pg.mkPen(color="#f90091", width=2))
        self.plot_widget.setLabel('left', '电压', units='V')
        self.plot_widget.setLabel('bottom', '采样点')
        self.plot_widget.setYRange(0, 3.3, padding=0)
        main_layout.addWidget(self.plot_widget, stretch=1)

        # 底部按钮区
        btn_layout = QHBoxLayout()
        btn_layout.setSpacing(15)

        self.clear_button = QPushButton("清空数据")
        self.clear_button.clicked.connect(self.clear_data)
        btn_layout.addWidget(self.clear_button)

        self.save_button = QPushButton("保存音频 (.wav)")
        self.save_button.clicked.connect(self.save_data)
        btn_layout.addWidget(self.save_button)

        self.play_button = QPushButton("播放音频")
        self.play_button.clicked.connect(self.play_data)
        btn_layout.addWidget(self.play_button)

        main_layout.addLayout(btn_layout)

        # 状态栏
        self.status_bar = QStatusBar()
        self.status_bar.showMessage("未连接串口")
        main_layout.addWidget(self.status_bar)

        self.setLayout(main_layout)

        # 刷新端口
        self.refresh_ports()

    def refresh_ports(self):
        import serial.tools.list_ports
        self.port_combo.clear()
        ports = serial.tools.list_ports.comports()
        for port in ports:
            self.port_combo.addItem(port.device)
        if not ports:
            self.status_bar.showMessage("未检测到可用串口")
        else:
            self.status_bar.showMessage(f"检测到 {len(ports)} 个串口")

    def toggle_connection(self):
        if self.serial_port and self.serial_port.is_open:
            self.disconnect_serial()
        else:
            self.connect_serial()

    def connect_serial(self):
        port_name = self.port_combo.currentText()
        baud_rate = int(self.baud_combo.currentText())
        try:
            self.serial_port = serial.Serial(port_name, baud_rate, timeout=1)
            self.read_thread_running = True
            self.read_thread = threading.Thread(target=self.read_serial)
            self.read_thread.daemon = True
            self.read_thread.start()
            self.connect_button.setText("断开连接")
            self.status_bar.showMessage(f"已连接串口 {port_name} @ {baud_rate}bps")
        except Exception as e:
            QMessageBox.critical(self, "连接错误", f"无法连接串口:\n{e}")
            self.status_bar.showMessage("连接失败")

    def disconnect_serial(self):
        self.read_thread_running = False
        if self.serial_port and self.serial_port.is_open:
            self.serial_port.close()
        self.connect_button.setText("连接")
        self.status_bar.showMessage("已断开串口连接")

    def read_serial(self):
        import struct
        while self.read_thread_running:
            try:
                if self.serial_port.in_waiting >= 2:
                    raw = self.serial_port.read(2)
                    value = struct.unpack('<H', raw)[0]  # 小端解包成 uint16_t
                    voltage = value / 4096.0 * 3.3
                    self.data_buffer.append(voltage)
                    # FFT采样处理
                    if self.fft_acquiring:
                        self.fft_buffer.append(voltage)
                        if len(self.fft_buffer) >= self.fft_points:
                            self.fft_acquiring = False
                            fft_data = self.fft_buffer[:self.fft_points]
                            self.process_fft(fft_data)
            except Exception:
                pass

    def update_plot(self):
        if self.data_buffer:
            data = self.data_buffer[-self.max_points:]
            x = np.arange(len(data))
            self.plot.setData(x, data)

    def clear_data(self):
        self.data_buffer = []
        self.plot.clear()
        self.status_bar.showMessage("数据已清空")

    def save_data(self):
        if not self.data_buffer:
            QMessageBox.warning(self, "提示", "当前没有数据可保存！")
            return
        path, _ = QFileDialog.getSaveFileName(self, "保存音频", "", "WAV 文件 (*.wav)")
        if path:
            signal = np.array(self.data_buffer)
            fs = int(self.samplerate_combo.currentText())
            cutoff = fs // 3  # 截止频率设为采样率的三分之一
            nyq = 0.5 * fs
            normal_cutoff = cutoff / nyq
            b, a = butter(5, normal_cutoff, btype='low', analog=False)
            filtered = lfilter(b, a, signal)
            normalized = (filtered - 1.65) / 1.65
            int_data = np.int16(normalized * 32767)
            wavfile.write(path, fs, int_data)
            self.status_bar.showMessage(f"音频已保存到: {path}")

    def play_data(self):
        if not self.data_buffer:
            QMessageBox.warning(self, "提示", "当前没有数据可播放！")
            return
        signal = np.array(self.data_buffer)
        fs = int(self.samplerate_combo.currentText())
        # 滤波
        cutoff = fs // 3  # 截止频率设为采样率的三分之一
        nyq = 0.5 * fs
        normal_cutoff = cutoff / nyq
        b, a = butter(5, normal_cutoff, btype='low', analog=False)
        filtered = lfilter(b, a, signal)
        normalized = (filtered - 1.65) / 1.65
        sd.play(normalized, samplerate=fs)
        self.status_bar.showMessage("正在播放音频...")
        sd.wait()
        self.status_bar.showMessage("播放结束")

    # ========== 新增FFT相关方法 ==========
    def set_fft_points(self, text):
        self.fft_points = int(text)

    def start_fft_measurement(self):
        if not self.serial_port or not self.serial_port.is_open:
            QMessageBox.warning(self, "提示", "请先连接串口！")
            return
        self.fft_buffer = []
        self.fft_acquiring = True
        self.fft_result_label.setText("主频: 采集中...")
        self.status_bar.showMessage("正在采集FFT数据...")

    def process_fft(self, data):
        fs = int(self.samplerate_combo.currentText())
        arr = np.array(data)
        arr = arr - np.mean(arr)  # 去直流分量
        fft_y = np.abs(np.fft.rfft(arr))
        fft_x = np.fft.rfftfreq(len(arr), d=1/fs)
        if len(fft_y) > 1:
            idx = np.argmax(fft_y[1:]) + 1  # 跳过直流分量
            freq = fft_x[idx]
            self.fft_result_label.setText(f"主频: {freq:.0f} Hz")
            self.status_bar.showMessage(f"主频测量完成: {freq:.0f} Hz")
        else:
            self.fft_result_label.setText("主频: -- Hz")
            self.status_bar.showMessage("主频测量失败")

if __name__ == '__main__':
    app = QApplication(sys.argv)
    win = SerialAudioVisualizer()
    win.show()
    sys.exit(app.exec_())