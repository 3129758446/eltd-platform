/* 
模块：近 7 天学习活跃度折线图
定位：展示每日学习人数与总时长趋势
数据：items[{ date, label, students, duration }]
*/
import { useMemo } from "react";
import { parseMaybeChinese } from "../../utils/text";
import { ChartContainer, type ChartOption } from "./chart-core";

export function LearningActivityChart({
  items,
}: {
  items: Array<{
    date: string;
    label: string;
    students: number;
    duration: number;
  }>;
}) {
  const option = useMemo<ChartOption>(
    () => ({
      tooltip: { trigger: "axis" },
      legend: {
        top: 0,
        right: 8,
      },
      grid: {
        top: 42,
        right: 20,
        bottom: 36,
        left: 44,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: items.map((item) => parseMaybeChinese(item.label)),
        axisTick: { show: false },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
      },
      series: [
        {
          name: "学习人数",
          type: "line",
          smooth: true,
          data: items.map((item) => item.students),
          symbol: "circle",
          symbolSize: 8,
        },
        {
          name: "学习时长",
          type: "line",
          smooth: true,
          data: items.map((item) => item.duration),
          symbol: "circle",
          symbolSize: 8,
        },
      ],
    }),
    [items],
  );

  return <ChartContainer option={option} />;
}
