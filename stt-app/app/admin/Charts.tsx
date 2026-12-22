'use client';

import { useEffect, useRef } from 'react';
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
  type ChartConfiguration,
} from 'chart.js';
import s from './admin.module.css';

Chart.register(
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip
);

const FONT_FAMILY = '"Segoe UI", system-ui, sans-serif';
const MUTED_COLOR = '#a5b5bd';
const GRID_COLOR = 'rgba(237, 242, 243, 0.08)';
const TOOLTIP_BG = 'rgba(13, 25, 35, 0.94)';
const TOOLTIP_BORDER = 'rgba(113, 214, 195, 0.28)';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function SparklineChart({
  values,
  color = '#71d6c3',
  label,
}: {
  values: number[];
  color?: string;
  label: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const safeValues = values.length > 1 ? values : [0, ...(values.length ? values : [0])];

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: {
        labels: safeValues.map((_, i) => String(i + 1)),
        datasets: [
          {
            data: safeValues,
            borderColor: color,
            backgroundColor: color + '24',
            borderWidth: 1.75,
            pointRadius: 0,
            pointHoverRadius: 0,
            tension: 0.35,
            fill: true,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 220 },
        plugins: { tooltip: { enabled: false }, legend: { display: false } },
        scales: {
          x: { display: false },
          y: { display: false, beginAtZero: true },
        },
      },
    };

    const chart = new Chart(canvas, config);
    return () => chart.destroy();
  }, [values, color]);

  return (
    <div className={s.sparkWrap} aria-hidden="true">
      <canvas ref={canvasRef} aria-label={label} />
    </div>
  );
}

export function DailyTrendChart({
  days,
  onSelectDate,
}: {
  days: Array<{ date: string; conversations: number; messages: number; sign: number; other: number }>;
  onSelectDate?: (date: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onSelectRef = useRef(onSelectDate);
  onSelectRef.current = onSelectDate;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const labels = days.map(d => d.date.slice(8) + '/' + d.date.slice(5, 7));
    const config: ChartConfiguration<'bar' | 'line'> = {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: 'Tin nhắn từ ký hiệu',
            data: days.map(d => d.sign),
            backgroundColor: '#71d6c3',
            borderRadius: 4,
            stack: 'messages',
            maxBarThickness: 28,
          },
          {
            type: 'bar',
            label: 'Nguồn tin nhắn khác',
            data: days.map(d => d.other),
            backgroundColor: '#48657a',
            borderRadius: 4,
            stack: 'messages',
            maxBarThickness: 28,
          },
          {
            type: 'line',
            label: 'Hội thoại',
            data: days.map(d => d.conversations),
            borderColor: '#f1cf96',
            backgroundColor: '#f1cf96',
            borderWidth: 2,
            pointRadius: 2.5,
            pointHoverRadius: 5,
            tension: 0.3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 240 },
        interaction: { mode: 'index', intersect: false },
        onClick: (_event, elements) => {
          if (!elements.length || !onSelectRef.current) return;
          const idx = elements[0].index;
          const target = days[idx];
          if (target) onSelectRef.current(target.date);
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: TOOLTIP_BG,
            borderColor: TOOLTIP_BORDER,
            borderWidth: 1,
            titleColor: '#edf2f3',
            bodyColor: '#d7e2e7',
            titleFont: { family: FONT_FAMILY, weight: 'bold' },
            bodyFont: { family: FONT_FAMILY },
            padding: 10,
            callbacks: {
              title: items => {
                const idx = items[0]?.dataIndex ?? 0;
                const d = days[idx];
                return d ? `${d.date.split('-').reverse().join('/')} · ${d.messages} tin nhắn` : '';
              },
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            grid: { display: false },
            border: { color: GRID_COLOR },
            ticks: {
              color: MUTED_COLOR,
              font: { family: FONT_FAMILY, size: 11 },
              maxRotation: 0,
              autoSkip: true,
              maxTicksLimit: 10,
            },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            border: { display: false },
            grid: { color: GRID_COLOR },
            ticks: {
              color: MUTED_COLOR,
              precision: 0,
              font: { family: FONT_FAMILY, size: 11 },
            },
          },
        },
      },
    };

    const chart = new Chart(canvas, config);
    return () => chart.destroy();
  }, [days]);

  return (
    <div className={s.chartCanvasWrap}>
      <canvas ref={canvasRef} />
    </div>
  );
}

export function TopicDonutChart({
  topics,
  activeTopic,
  onSelectTopic,
}: {
  topics: Array<{ id: string; label: string; color: string; conversations: number; messages: number; sharePct: number }>;
  activeTopic: string | null;
  onSelectTopic: (topicId: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onSelectRef = useRef(onSelectTopic);
  onSelectRef.current = onSelectTopic;

  const nonEmpty = topics.filter(t => t.conversations > 0);
  const total = nonEmpty.reduce((sum, t) => sum + t.conversations, 0);
  const activeEntry = activeTopic ? topics.find(t => t.id === activeTopic) : undefined;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !nonEmpty.length) return;

    const config: ChartConfiguration<'doughnut'> = {
      type: 'doughnut',
      data: {
        labels: nonEmpty.map(t => t.label),
        datasets: [
          {
            data: nonEmpty.map(t => t.conversations),
            backgroundColor: nonEmpty.map(t =>
              !activeTopic || activeTopic === t.id ? t.color : t.color + '45'
            ),
            borderColor: '#16222a',
            borderWidth: 2,
            hoverOffset: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        animation: prefersReducedMotion() ? false : { duration: 220 },
        onClick: (_event, elements) => {
          if (!elements.length) return;
          const clicked = nonEmpty[elements[0].index];
          if (clicked) onSelectRef.current(clicked.id);
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: TOOLTIP_BG,
            borderColor: TOOLTIP_BORDER,
            borderWidth: 1,
            titleColor: '#edf2f3',
            bodyColor: '#d7e2e7',
            padding: 10,
            callbacks: {
              label: ctx => {
                const item = nonEmpty[ctx.dataIndex];
                return item
                  ? ` ${item.conversations} hội thoại (${item.sharePct}%) · ${item.messages} tin nhắn`
                  : '';
              },
            },
          },
        },
      },
    };

    const chart = new Chart(canvas, config);
    return () => chart.destroy();
  }, [nonEmpty, activeTopic]);

  if (!nonEmpty.length) {
    return <p className={s.muted}>Chưa có dữ liệu chủ đề trong khoảng thời gian đã chọn.</p>;
  }

  return (
    <div className={s.donutBox}>
      <canvas ref={canvasRef} aria-label="Phân bố chủ đề giao tiếp" />
      <div className={s.donutCenter} aria-hidden="true">
        <strong>{(activeEntry ? activeEntry.conversations : total).toLocaleString('vi-VN')}</strong>
        <span>{activeEntry ? activeEntry.label : 'hội thoại'}</span>
      </div>
    </div>
  );
}

export function DepthBarChart({
  distribution,
  onSelectDepth,
}: {
  distribution: Array<{ bucket: string; label: string; count: number; sharePct: number }>;
  onSelectDepth?: (bucket: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onSelectRef = useRef(onSelectDepth);
  onSelectRef.current = onSelectDepth;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const config: ChartConfiguration<'bar'> = {
      type: 'bar',
      data: {
        labels: distribution.map(d => d.label),
        datasets: [
          {
            label: 'Số hội thoại',
            data: distribution.map(d => d.count),
            backgroundColor: ['#48657a', '#7ab8f5', '#71d6c3', '#f1cf96'],
            borderRadius: 6,
            maxBarThickness: 26,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 220 },
        onClick: (_event, elements) => {
          if (!elements.length || !onSelectRef.current) return;
          const item = distribution[elements[0].index];
          if (item) onSelectRef.current(item.bucket);
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: TOOLTIP_BG,
            borderColor: TOOLTIP_BORDER,
            borderWidth: 1,
            padding: 10,
            callbacks: {
              label: ctx => {
                const item = distribution[ctx.dataIndex];
                return item ? ` ${item.count} hội thoại (${item.sharePct}%)` : '';
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: GRID_COLOR },
            border: { display: false },
            ticks: { color: MUTED_COLOR, precision: 0, font: { family: FONT_FAMILY, size: 11 } },
          },
          y: {
            grid: { display: false },
            border: { display: false },
            ticks: { color: '#edf2f3', font: { family: FONT_FAMILY, size: 12 } },
          },
        },
      },
    };

    const chart = new Chart(canvas, config);
    return () => chart.destroy();
  }, [distribution]);

  return (
    <div className={s.depthChartWrap}>
      <canvas ref={canvasRef} aria-label="Phân bố độ sâu hội thoại" />
    </div>
  );
}

export function DeviceFpsChart({
  samples,
}: {
  samples: Array<{ time: number; camera: number; pose: number | undefined }>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !samples.length) return;

    const labels = samples.map(sample =>
      new Date(sample.time).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
    );

    const config: ChartConfiguration<'line'> = {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Camera FPS',
            data: samples.map(sample => sample.camera),
            borderColor: '#71d6c3',
            backgroundColor: 'rgba(113, 214, 195, 0.14)',
            borderWidth: 2,
            pointRadius: 2.5,
            tension: 0.25,
            fill: true,
          },
          {
            label: 'FPS xử lý tư thế',
            data: samples.map(sample => sample.pose ?? null),
            borderColor: '#7ab8f5',
            backgroundColor: 'rgba(122, 184, 245, 0.08)',
            borderWidth: 2,
            pointRadius: 2.5,
            tension: 0.25,
            spanGaps: true,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 200 },
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: TOOLTIP_BG,
            borderColor: TOOLTIP_BORDER,
            borderWidth: 1,
            padding: 10,
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: GRID_COLOR },
            ticks: { color: MUTED_COLOR, maxTicksLimit: 8, font: { family: FONT_FAMILY, size: 11 } },
          },
          y: {
            beginAtZero: true,
            grid: { color: GRID_COLOR },
            border: { display: false },
            ticks: { color: MUTED_COLOR, precision: 0, font: { family: FONT_FAMILY, size: 11 } },
          },
        },
      },
    };

    const chart = new Chart(canvas, config);
    return () => chart.destroy();
  }, [samples]);

  return (
    <div className={s.chartCanvasWrap}>
      <canvas ref={canvasRef} aria-label="Biểu đồ FPS theo lần đo" />
    </div>
  );
}

export function HourlyHeatmap({
  hours,
  activeHour,
  onSelectHour,
}: {
  hours: Array<{ hour: number; messages: number; conversations: number; sign: number }>;
  activeHour: number | null;
  onSelectHour: (hour: number) => void;
}) {
  const maxMsg = Math.max(1, ...hours.map(h => h.messages));

  return (
    <div className={s.heatmapGrid} role="group" aria-label="Nhịp hoạt động 24 giờ theo giờ Việt Nam">
      {hours.map(cell => {
        const ratio = cell.messages / maxMsg;
        const level = cell.messages === 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.55 ? 2 : ratio < 0.85 ? 3 : 4;
        const active = activeHour === cell.hour;
        return (
          <button
            key={cell.hour}
            type="button"
            className={s.heatCell}
            data-level={level}
            aria-pressed={active}
            title={`${String(cell.hour).padStart(2, '0')}:00 · ${cell.messages} tin nhắn · ${cell.conversations} hội thoại (${cell.sign} ký hiệu)`}
            onClick={() => onSelectHour(cell.hour)}
          >
            <span className={s.heatHour}>{String(cell.hour).padStart(2, '0')}h</span>
            <strong className={s.heatVal}>{cell.messages}</strong>
          </button>
        );
      })}
    </div>
  );
}
