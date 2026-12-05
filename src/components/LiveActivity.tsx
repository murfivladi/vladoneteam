import { useEffect, useRef } from "react";

/** Живой поток работы агента: размышления модели, вызовы инструментов и их вывод */
export function LiveActivity({ text }: { text: string }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [text]);
  return (
    <details className="activity" open>
      <summary><span className="live-dot" aria-hidden="true" /> Ход работы</summary>
      <pre ref={box}>{text}</pre>
    </details>
  );
}
