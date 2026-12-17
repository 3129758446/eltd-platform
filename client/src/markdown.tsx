/*
模块：Markdown 渲染器
定位：基于 react-markdown + GFM + 代码高亮组件实现，保留项目自定义图片解析与复制能力
要点：支持常见 Markdown 语法扩展，便于后续继续接入表格、任务列表等能力
用法：<MarkdownRenderer content={md} />
*/
import { Children, isValidElement, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Button, Typography } from "antd";
import { CopyOutlined } from "@ant-design/icons";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { PrismLight as SyntaxHighlighter } from "react-syntax-highlighter";
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash";
import javascript from "react-syntax-highlighter/dist/esm/languages/prism/javascript";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import jsx from "react-syntax-highlighter/dist/esm/languages/prism/jsx";
import markdown from "react-syntax-highlighter/dist/esm/languages/prism/markdown";
import tsx from "react-syntax-highlighter/dist/esm/languages/prism/tsx";
import typescript from "react-syntax-highlighter/dist/esm/languages/prism/typescript";
import { prism } from "react-syntax-highlighter/dist/esm/styles/prism";

// 语言映射表
SyntaxHighlighter.registerLanguage("bash", bash); 
SyntaxHighlighter.registerLanguage("javascript", javascript);
SyntaxHighlighter.registerLanguage("json", json);
SyntaxHighlighter.registerLanguage("jsx", jsx);
SyntaxHighlighter.registerLanguage("markdown", markdown);
SyntaxHighlighter.registerLanguage("tsx", tsx);
SyntaxHighlighter.registerLanguage("typescript", typescript);

// 图片解析函数
function resolveImage(src: string) {
  // Markdown 中既支持绝对 http 链接，也支持相对路径自动映射到服务端静态资源接口。
  if (/^https?:\/\//.test(src)) return src;
  if (src.startsWith("/api/static/")) return src;
  return `/api/static/${src.replace(/^\.?\//, "")}`;
}

// 文本内容提取函数
function getTextContent(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(getTextContent).join("");
  }

  if (isValidElement(node)) {
    return getTextContent((node.props as { children?: ReactNode }).children);
  }

  return "";
}

// 代码块提取函数
function extractCodeBlock(children: ReactNode) {
  // react-markdown 会把 ```code``` 包成 pre > code，这里把语言和纯文本提取出来交给高亮组件。
  const [firstChild] = Children.toArray(children);
  if (!isValidElement(firstChild)) {
    return null;
  }

  const props = firstChild.props as {
    className?: string;
    children?: ReactNode;
  };
  const className = props.className ?? "";
  const match = /language-([\w-]+)/.exec(className);

  return {
    code: getTextContent(props.children).replace(/\n$/, ""),
    lang: normalizeCodeLang(match?.[1]),
  };
}

// 代码块语言归一化函数
function normalizeCodeLang(lang?: string) {
  if (!lang) return "javascript";

  const aliases: Record<string, string> = {
    js: "javascript",
    jsx: "jsx",
    ts: "typescript",
    tsx: "tsx",
    shell: "bash",
    sh: "bash",
    cmd: "bash",
    json5: "json",
    md: "markdown",
  };

  return aliases[lang] ?? lang;
}

// Markdown 渲染器组件
export function MarkdownRenderer({ content }: { content: string }) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href = "", ...props }) => (
        <a href={href} target="_blank" rel="noreferrer" {...props} />
      ),
      img: ({ src = "", alt = "", ...props }) => (
        // 统一把 Markdown 图片地址映射到项目可访问的静态资源路径。
        <img
          {...props}
          src={resolveImage(src)}
          alt={alt}
        />
      ),
      pre: ({ children }) => {
        const block = extractCodeBlock(children);
        if (!block) {
          return <pre>{children}</pre>;
        }

        // 代码块单独交给高亮组件渲染，并提供复制按钮。
        return <CodeBlock code={block.code} lang={block.lang} />;
      },
    }),
    [],
  );

  return (
    <Typography className="markdown-body">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </Typography>
  );
}

// 代码块组件
function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      // 复制成功后短暂反馈“已复制”，避免引入额外提示组件。
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div>
      <Button icon={<CopyOutlined />} onClick={handleCopy}>
        {copied ? "已复制" : "复制"}
      </Button>
      <SyntaxHighlighter language={lang} style={prism} showLineNumbers wrapLongLines>
        {code}
      </SyntaxHighlighter>
    </div>
  );
}
