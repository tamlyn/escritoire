/** A key hint for a palette's footer. */
export function Hint({ keys, children }: { keys: string[]; children: string }) {
  return (
    <span className="flex items-center gap-1.5">
      {keys.map((key) => (
        <kbd key={key} className="bg-background text-foreground inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm border px-1 font-sans text-[11px]">
          {key.replace(/\+$/, '')}
        </kbd>
      ))}
      {children}
    </span>
  )
}

/** The text with the characters at the given positions emphasised. */
export function Highlighted({ text, positions }: { text: string; positions: Set<number> }) {
  if (positions.size === 0) return text
  // Runs of matched and unmatched characters, by code point as fzf counts them.
  const runs: { text: string; matched: boolean }[] = []
  ;[...text].forEach((char, index) => {
    const matched = positions.has(index)
    const last = runs.at(-1)
    if (last?.matched === matched) last.text += char
    else runs.push({ text: char, matched })
  })
  return runs.map((run, index) =>
    run.matched ? (
      <mark key={index} className="text-foreground in-data-[selected=true]:text-primary-foreground bg-transparent font-semibold">
        {run.text}
      </mark>
    ) : (
      <span key={index}>{run.text}</span>
    ),
  )
}
