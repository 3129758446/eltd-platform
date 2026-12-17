/* 
模块：课程分类分布饼图
定位：展示课程分类与占比，并在圆心展示总数
数据：items[{ name, value }]
*/
import { useMemo } from "react";
import { parseMaybeChinese, trimLabel } from "../../utils/text";
import { ChartContainer, type ChartOption } from "./chart-core";

export function CourseCategoryChart({
  items,
}: {
  items: Array<{ name: string; value: number }>;
}) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const option = useMemo<ChartOption>(
    () => ({
      tooltip: {
        trigger: "item",
        formatter: "{b}: {c} ({d}%)",
      },
      legend: {
        orient: "vertical",
        right: 8,
        top: "middle",
        itemWidth: 12,
        itemHeight: 12,
        formatter: (name) => trimLabel(parseMaybeChinese(name), 8),
      },
      series: [
        {
          name: "课程分类",
          type: "pie",
          // 环形图 + 中心文字的组合更适合展示“分布 + 总量”。
          radius: ["42%", "68%"],
          center: ["36%", "50%"],
          avoidLabelOverlap: true,
          label: {
            formatter: "{c}",
          },
          data: items.map((item) => ({
            name: parseMaybeChinese(item.name),
            value: item.value,
          })),
        },
      ],
      graphic: {
        type: "group",
        left: "31%",
        top: "43%",
        // graphic 额外叠加中心文案，避免把总数塞进 tooltip 才能看到。
        children: [
          {
            type: "text",
            style: {
              text: "分类",
              fontSize: 13,
              textAlign: "center",
            },
          },
          {
            type: "text",
            top: 24,
            style: {
              text: String(total),
              fontSize: 24,
              textAlign: "center",
            },
          },
        ],
      },
    }),
    [items, total],
  );

  return <ChartContainer option={option} />;
}
