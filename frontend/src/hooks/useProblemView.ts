// Loads the problem an interview works from, for the rounds that show it beside the editor.
import { useEffect, useState } from 'react'
import type { InterviewDto } from '@ip/shared'
import type { ProblemView } from '../components/ProblemPanel'
import type { Api } from '../services/api'

export function useProblemView(
  interview: Pick<InterviewDto, 'id' | 'problemId' | 'customPrompt'>,
  getProblem: Api['getProblem'],
): ProblemView {
  const [view, setView] = useState<ProblemView>({ kind: 'loading' })
  const { id: interviewId, problemId, customPrompt } = interview
  useEffect(() => {
    let cancelled = false
    setView({ kind: 'loading' })
    getProblem(interviewId)
      .then((problem) => {
        if (cancelled) return
        if (problem) setView({ kind: 'problem', problem })
        else if (customPrompt) setView({ kind: 'custom', markdown: customPrompt })
        else setView({ kind: 'none' })
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setView({ kind: 'error', message: err instanceof Error ? err.message : 'unknown error' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [getProblem, interviewId, problemId, customPrompt])
  return view
}
