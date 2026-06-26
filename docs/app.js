"use strict";

const ADC_FULL_SCALE = 4096;
const ADC_REF_VOLTAGE = 3.3;
const MAX_SAMPLES = 1125000;
const VIRTUAL_SAMPLE_COUNT = 2048;

const state = {
  port: null,
  reader: null,
  keepReading: false,
  leftoverByte: null,
  samples: [],
  fftCapture: null,
  spectrum: [],
  mainFrequency: null,
  startTime: 0,
  totalSamples: 0,
  playbackSource: null,
};

const els = {
  baudRate: document.querySelector("#baudRate"),
  sampleRate: document.querySelector("#sampleRate"),
  fftSize: document.querySelector("#fftSize"),
  connectButton: document.querySelector("#connectButton"),
  fftButton: document.querySelector("#fftButton"),
  saveButton: document.querySelector("#saveButton"),
  playButton: document.querySelector("#playButton"),
  clearButton: document.querySelector("#clearButton"),
  connectionStatus: document.querySelector("#connectionStatus"),
  statusText: document.querySelector("#statusText"),
  sampleCount: document.querySelector("#sampleCount"),
  vppValue: document.querySelector("#vppValue"),
  mainFrequency: document.querySelector("#mainFrequency"),
  receiveRate: document.querySelector("#receiveRate"),
  spectrumRange: document.querySelector("#spectrumRange"),
  waveformCanvas: document.querySelector("#waveformCanvas"),
  spectrumCanvas: document.querySelector("#spectrumCanvas"),
};

const waveCtx = els.waveformCanvas.getContext("2d");
const spectrumCtx = els.spectrumCanvas.getContext("2d");

function setStatus(text, mode = "idle") {
  els.statusText.textContent = text;
  els.connectionStatus.classList.toggle("connected", mode === "connected");
  els.connectionStatus.classList.toggle("warning", mode === "warning");
}

function updateButtons() {
  const connected = Boolean(state.port);
  const hasSamples = state.samples.length > 0;
  els.connectButton.textContent = connected ? "断开" : "连接";
  els.fftButton.disabled = !connected;
  els.saveButton.disabled = !hasSamples;
  els.playButton.disabled = !hasSamples;
  els.clearButton.disabled = !hasSamples;
  els.baudRate.disabled = connected;
}

function updateMetrics() {
  els.sampleCount.textContent = state.samples.length.toLocaleString("zh-CN");

  if (state.samples.length > 1) {
    const tail = state.samples.slice(-Math.min(4096, state.samples.length));
    let min = Infinity;
    let max = -Infinity;
    for (const value of tail) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
    els.vppValue.textContent = `${(max - min).toFixed(3)} V`;
  } else {
    els.vppValue.textContent = "-- V";
  }

  els.mainFrequency.textContent =
    state.mainFrequency === null ? "-- Hz" : `${state.mainFrequency.toFixed(0)} Hz`;

  if (state.startTime && state.totalSamples > 0) {
    const seconds = (performance.now() - state.startTime) / 1000;
    const rate = seconds > 0 ? state.totalSamples / seconds : 0;
    els.receiveRate.textContent = `${rate.toFixed(0)} Sa/s`;
  } else {
    els.receiveRate.textContent = "-- Sa/s";
  }
}

function appendSample(rawValue) {
  const voltage = (rawValue / ADC_FULL_SCALE) * ADC_REF_VOLTAGE;
  state.samples.push(voltage);
  state.totalSamples += 1;

  if (state.samples.length > MAX_SAMPLES) {
    state.samples.splice(0, state.samples.length - MAX_SAMPLES);
  }

  if (state.fftCapture) {
    state.fftCapture.values.push(voltage);
    if (state.fftCapture.values.length >= state.fftCapture.size) {
      const values = state.fftCapture.values.slice(0, state.fftCapture.size);
      state.fftCapture = null;
      processFft(values);
    }
  }
}

function handleChunk(chunk) {
  let index = 0;
  if (state.leftoverByte !== null) {
    if (chunk.length > 0) {
      appendSample(state.leftoverByte | (chunk[0] << 8));
      state.leftoverByte = null;
      index = 1;
    }
  }

  for (; index + 1 < chunk.length; index += 2) {
    appendSample(chunk[index] | (chunk[index + 1] << 8));
  }

  if (index < chunk.length) {
    state.leftoverByte = chunk[index];
  }
}

async function connectSerial() {
  if (!("serial" in navigator)) {
    els.connectionStatus.textContent = "不可用";
    setStatus("当前浏览器不支持 Web Serial", "warning");
    return;
  }

  try {
    const baudRate = Number(els.baudRate.value);
    state.port = await navigator.serial.requestPort();
    await state.port.open({ baudRate });
    state.keepReading = true;
    state.leftoverByte = null;
    state.startTime = performance.now();
    state.totalSamples = 0;
    els.connectionStatus.textContent = "已连接";
    setStatus(`串口已连接，波特率 ${baudRate}`, "connected");
    updateButtons();
    readLoop();
  } catch (error) {
    state.port = null;
    els.connectionStatus.textContent = "未连接";
    setStatus(`连接失败：${error.message}`, "warning");
    updateButtons();
  }
}

async function disconnectSerial() {
  state.keepReading = false;
  state.fftCapture = null;

  try {
    if (state.reader) {
      await state.reader.cancel();
      state.reader.releaseLock();
      state.reader = null;
    }
    if (state.port) {
      await state.port.close();
    }
  } catch (error) {
    setStatus(`断开时出现问题：${error.message}`, "warning");
  } finally {
    state.port = null;
    els.connectionStatus.textContent = "未连接";
    setStatus("串口已断开");
    updateButtons();
  }
}

async function readLoop() {
  while (state.port && state.keepReading) {
    try {
      state.reader = state.port.readable.getReader();
      while (state.keepReading) {
        const { value, done } = await state.reader.read();
        if (done) break;
        if (value) handleChunk(value);
      }
    } catch (error) {
      if (state.keepReading) {
        els.connectionStatus.textContent = "异常";
        setStatus(`读取失败：${error.message}`, "warning");
      }
    } finally {
      if (state.reader) {
        state.reader.releaseLock();
        state.reader = null;
      }
    }
  }
}

function drawGrid(ctx, width, height, horizontal, vertical) {
  ctx.strokeStyle = "#dce7e2";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= horizontal; i += 1) {
    const y = Math.round((i / horizontal) * height) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  for (let i = 0; i <= vertical; i += 1) {
    const x = Math.round((i / vertical) * width) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  ctx.stroke();
}

function resizeCanvas(canvas, ctx) {
  const rect = canvas.getBoundingClientRect();
  const scale = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(rect.width * scale));
  const height = Math.max(1, Math.round(rect.height * scale));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { width, height };
}

function drawWaveform() {
  const { width, height } = resizeCanvas(els.waveformCanvas, waveCtx);
  waveCtx.clearRect(0, 0, width, height);
  waveCtx.fillStyle = "#fbfdfc";
  waveCtx.fillRect(0, 0, width, height);
  drawGrid(waveCtx, width, height, 6, 12);

  const count = state.samples.length;
  if (count === 0) {
    drawEmptyLabel(waveCtx, width, height, "等待数据");
    return;
  }

  const visibleCount = Math.min(count, Math.max(VIRTUAL_SAMPLE_COUNT, Math.floor(width)));
  const start = count - visibleCount;
  const step = width / Math.max(visibleCount - 1, 1);

  waveCtx.strokeStyle = "#e13d5a";
  waveCtx.lineWidth = Math.max(2, Math.round(width / 760));
  waveCtx.beginPath();

  for (let i = 0; i < visibleCount; i += 1) {
    const voltage = state.samples[start + i];
    const x = i * step;
    const y = height - (voltage / ADC_REF_VOLTAGE) * height;
    if (i === 0) waveCtx.moveTo(x, y);
    else waveCtx.lineTo(x, y);
  }
  waveCtx.stroke();

  waveCtx.fillStyle = "#61706a";
  waveCtx.font = `${Math.max(12, Math.round(width / 90))}px system-ui`;
  waveCtx.fillText("3.3 V", 12, 22);
  waveCtx.fillText("0 V", 12, height - 12);
}

function drawSpectrum() {
  const { width, height } = resizeCanvas(els.spectrumCanvas, spectrumCtx);
  spectrumCtx.clearRect(0, 0, width, height);
  spectrumCtx.fillStyle = "#fbfdfc";
  spectrumCtx.fillRect(0, 0, width, height);
  drawGrid(spectrumCtx, width, height, 5, 12);

  if (state.spectrum.length === 0) {
    drawEmptyLabel(spectrumCtx, width, height, "等待测频");
    return;
  }

  const maxBin = Math.min(state.spectrum.length, Math.floor(width / 3));
  let peak = 0;
  for (let i = 0; i < maxBin; i += 1) {
    if (state.spectrum[i].magnitude > peak) peak = state.spectrum[i].magnitude;
  }
  const scale = peak > 0 ? height * 0.82 / peak : 1;
  const barWidth = Math.max(1, width / maxBin);

  spectrumCtx.fillStyle = "#3178c6";
  for (let i = 0; i < maxBin; i += 1) {
    const barHeight = state.spectrum[i].magnitude * scale;
    spectrumCtx.fillRect(
      i * barWidth,
      height - barHeight,
      Math.max(1, barWidth - 1),
      barHeight,
    );
  }
}

function drawEmptyLabel(ctx, width, height, label) {
  ctx.fillStyle = "#7b8983";
  ctx.font = `700 ${Math.max(14, Math.round(width / 72))}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, width / 2, height / 2);
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function render() {
  drawWaveform();
  drawSpectrum();
  updateMetrics();
  requestAnimationFrame(render);
}

function startFftMeasurement() {
  const size = Number(els.fftSize.value);
  if (state.samples.length >= size) {
    processFft(state.samples.slice(-size));
  } else {
    state.fftCapture = { size, values: [] };
    state.mainFrequency = null;
    els.mainFrequency.textContent = "采集中";
    setStatus(`正在采集 ${size} 点 FFT 数据`, "connected");
  }
}

function processFft(values) {
  const sampleRate = Number(els.sampleRate.value);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const real = values.map((value) => value - mean);
  const imag = new Array(real.length).fill(0);
  fft(real, imag);

  const bins = [];
  const half = Math.floor(real.length / 2);
  let bestIndex = 1;
  let bestMagnitude = 0;

  for (let i = 1; i <= half; i += 1) {
    const magnitude = Math.hypot(real[i], imag[i]);
    const frequency = (i * sampleRate) / real.length;
    bins.push({ frequency, magnitude });
    if (magnitude > bestMagnitude) {
      bestMagnitude = magnitude;
      bestIndex = i;
    }
  }

  state.spectrum = bins;
  state.mainFrequency = (bestIndex * sampleRate) / real.length;
  els.spectrumRange.textContent = `0 - ${(sampleRate / 2).toFixed(0)} Hz`;
  setStatus(`主频测量完成：${state.mainFrequency.toFixed(0)} Hz`, "connected");
}

function fft(real, imag) {
  const n = real.length;
  if ((n & (n - 1)) !== 0) {
    throw new Error("FFT size must be a power of two");
  }

  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imag[i], imag[j]] = [imag[j], imag[i]];
    }
  }

  for (let length = 2; length <= n; length <<= 1) {
    const angle = (-2 * Math.PI) / length;
    const wLengthReal = Math.cos(angle);
    const wLengthImag = Math.sin(angle);
    for (let i = 0; i < n; i += length) {
      let wReal = 1;
      let wImag = 0;
      for (let j = 0; j < length / 2; j += 1) {
        const evenIndex = i + j;
        const oddIndex = evenIndex + length / 2;
        const oddReal = real[oddIndex] * wReal - imag[oddIndex] * wImag;
        const oddImag = real[oddIndex] * wImag + imag[oddIndex] * wReal;
        real[oddIndex] = real[evenIndex] - oddReal;
        imag[oddIndex] = imag[evenIndex] - oddImag;
        real[evenIndex] += oddReal;
        imag[evenIndex] += oddImag;
        const nextWReal = wReal * wLengthReal - wImag * wLengthImag;
        wImag = wReal * wLengthImag + wImag * wLengthReal;
        wReal = nextWReal;
      }
    }
  }
}

function normalizedAudioData() {
  return state.samples.map((voltage) => {
    const centered = (voltage - ADC_REF_VOLTAGE / 2) / (ADC_REF_VOLTAGE / 2);
    return Math.max(-1, Math.min(1, centered));
  });
}

function saveWav() {
  if (state.samples.length === 0) return;
  const sampleRate = Number(els.sampleRate.value);
  const wav = encodeWav(normalizedAudioData(), sampleRate);
  const url = URL.createObjectURL(wav);
  const anchor = document.createElement("a");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  anchor.href = url;
  anchor.download = `stm32-audio-${timestamp}.wav`;
  anchor.click();
  URL.revokeObjectURL(url);
  setStatus("WAV 文件已生成");
}

async function playAudio() {
  if (state.samples.length === 0) return;

  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) {
    setStatus("当前浏览器不支持音频播放", "warning");
    return;
  }

  if (state.playbackSource) {
    state.playbackSource.stop();
    state.playbackSource = null;
    els.playButton.textContent = "播放";
    setStatus("播放已停止");
    return;
  }

  const sampleRate = Number(els.sampleRate.value);
  const audioContext = new AudioContext({ sampleRate });
  const data = normalizedAudioData();
  const buffer = audioContext.createBuffer(1, data.length, sampleRate);
  buffer.copyToChannel(Float32Array.from(data), 0);

  const source = audioContext.createBufferSource();
  source.buffer = buffer;
  source.connect(audioContext.destination);
  source.onended = () => {
    state.playbackSource = null;
    els.playButton.textContent = "播放";
    setStatus("播放结束");
  };
  state.playbackSource = source;
  els.playButton.textContent = "停止";
  await audioContext.resume();
  source.start();
  setStatus("正在播放");
}

function encodeWav(samples, sampleRate) {
  const bytesPerSample = 2;
  const blockAlign = bytesPerSample;
  const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * bytesPerSample, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples.length * bytesPerSample, true);

  let offset = 44;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += bytesPerSample;
  }

  return new Blob([view], { type: "audio/wav" });
}

function writeString(view, offset, string) {
  for (let i = 0; i < string.length; i += 1) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

function clearData() {
  state.samples = [];
  state.fftCapture = null;
  state.spectrum = [];
  state.mainFrequency = null;
  state.startTime = state.port ? performance.now() : 0;
  state.totalSamples = 0;
  els.spectrumRange.textContent = "等待测频";
  setStatus(state.port ? "数据已清空" : "等待浏览器串口授权", state.port ? "connected" : "idle");
  updateButtons();
}

els.connectButton.addEventListener("click", () => {
  if (state.port) disconnectSerial();
  else connectSerial();
});
els.fftButton.addEventListener("click", startFftMeasurement);
els.saveButton.addEventListener("click", saveWav);
els.playButton.addEventListener("click", playAudio);
els.clearButton.addEventListener("click", clearData);

if (!("serial" in navigator)) {
  els.connectionStatus.textContent = "不可用";
  setStatus("当前浏览器不支持 Web Serial", "warning");
}

updateButtons();
render();
