/* 
模块：课程选课人数柱状图
定位：展示 TOP 列表的课程选课人数对比
数据：items[{ name, value }]
*/
import { useMemo } from "react";
import { parseMaybeChinese, trimLabel } from "../../utils/text";
import { ChartContainer, type ChartOption } from "./chart-core";

export function CourseEnrollmentChart({
  items,
}: {
  items: Array<{ name: string; value: number }>;
}) {
  const option = useMemo<ChartOption>(
    () => ({
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
      },
      grid: {
        top: 28,
        right: 16,
        bottom: 42,
        left: 44,
        containLabel: true,
      },
      xAxis: {
        type: "category",
        data: items.map((item) => trimLabel(parseMaybeChinese(item.name), 6)),
        axisTick: { show: false },
      },
      yAxis: {
        type: "value",
        minInterval: 1,
      },
      series: [
        {
          name: "选课人数",
          type: "bar",
          data: items.map((item) => item.value),
          barMaxWidth: 42,
          label: {
            show: true,
            position: "top",
          },
        },
      ],
    }),
    [items],
  );

  return <ChartContainer option={option} />;
}
