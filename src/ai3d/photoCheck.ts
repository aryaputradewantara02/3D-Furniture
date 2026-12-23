import { buildGlbFromSpec, renderGlbSnapshot, type Vision3dSpec } from "./GlbViewer"

export type Job3dStatus = {
  status: "running" | "done" | "error"
  progress?: number
  stage?: string
  modelUrl?: string | null
  spec?: Vision3dSpec | null
  review?: Review | null
  reply?: string | null
  error?: string | null
}

type Review = {
  ok: boolean
  better: "current" | "previous"
  summary: string
  remaining: string
  spec: Vision3dSpec | null
}

type Candidate = { spec: Vision3dSpec; blob: Blob; shot: string }

/** Tunggu tugas AI 3D di server sampai selesai. `onTick` dipanggil tiap kali statusnya diperiksa. */
export async function waitForJob(jobId: string, onTick?: (st: Job3dStatus) => void): Promise<Job3dStatus> {
  while (true) {
    await new Promise((r) => setTimeout(r, 1500))
    const res = await fetch(`/api/3d/job/${jobId}`)
    const st = await res.json().catch(() => null) as Job3dStatus | null
    if (!res.ok || !st) throw new Error(st?.error || "Gagal memeriksa progres AI 3D.")
    if (st.status === "error") throw new Error(st.error || "Generasi AI 3D gagal.")
    onTick?.(st)
    if (st.status === "done") return st
  }
}

async function requestReview(body: Record<string, unknown>): Promise<Review> {
  const res = await fetch("/api/3d/review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || !data.job) throw new Error(data.error || `Server menolak pengecekan (${res.status})`)
  const { review } = await waitForJob(data.job)
  if (!review) throw new Error("Hasil pengecekan kosong.")
  return review
}

async function imageAspect(dataUrl: string): Promise<number> {
  const img = new Image()
  img.src = dataUrl
  await img.decode()
  return img.naturalWidth / Math.max(1, img.naturalHeight)
}

/**
 * Bandingkan model dengan foto aslinya, perbaiki yang beda, lalu cek lagi.
 * Perbaikan hanya dipakai kalau pengecekan berikutnya menilai hasilnya lebih mirip, jadi model tidak pernah jadi lebih buruk
 * menurut penilaian AI. Kalau pengecekan gagal di tengah jalan, versi terbaik sejauh ini yang dikembalikan.
 */
export async function matchToPhoto(opts: {
  spec: Vision3dSpec
  photo: string
  prompt: string
  fixRounds: number
  onCheck: (n: number, total: number) => void
}): Promise<{ spec: Vision3dSpec; blob: Blob; note: string }> {
  const { photo, prompt, fixRounds, onCheck } = opts
  const firstBlob = await buildGlbFromSpec(opts.spec)
  const result = { spec: opts.spec, blob: firstBlob }
  const applied: string[] = []
  let remaining = ""
  let looksRight = false
  let revertedFix = false

  try {
    const aspect = await imageAspect(photo)
    const shoot = async (spec: Vision3dSpec, blob: Blob): Promise<Candidate> => ({
      spec, blob, shot: await renderGlbSnapshot(blob, spec.camera ?? { yaw: 0, pitch: 10 }, aspect),
    })
    let best = await shoot(result.spec, result.blob)
    let trial: (Candidate & { summary: string }) | null = null

    for (let round = 0; round <= fixRounds; round++) {
      onCheck(round + 1, fixRounds + 1)
      const current: Candidate = trial ?? best
      const review = await requestReview({
        image: photo,
        render: current.shot,
        previousRender: trial ? best.shot : undefined,
        spec: current.spec,
        prompt,
        canFix: round < fixRounds,
      })
      if (trial) {
        if (review.better === "previous") {
          revertedFix = true
          break
        }
        best = trial
        result.spec = trial.spec
        result.blob = trial.blob
        if (trial.summary) applied.push(trial.summary)
      }
      looksRight = review.ok
      remaining = review.remaining
      if (review.ok || !review.spec) break
      trial = { ...(await shoot(review.spec, await buildGlbFromSpec(review.spec))), summary: review.summary }
    }
  } catch (e) {
    console.warn("[ai3d] pengecekan foto berhenti:", e)
    const why = String((e as Error)?.message || e)
    return { ...result, note: `${applied.length ? `Diperbaiki setelah dibandingkan dengan foto: ${applied.join("; ")}. ` : ""}Pengecekan dengan foto belum selesai (${why}).` }
  }

  const notes: string[] = []
  if (applied.length) notes.push(`Diperbaiki setelah dibandingkan dengan foto: ${applied.join("; ")}.`)
  else if (looksRight) notes.push("Sudah dibandingkan dengan foto, bentuknya sesuai.")
  else if (revertedFix) notes.push("AI sempat mencoba memperbaiki, tapi hasil pertama lebih mirip foto, jadi itu yang dipakai.")
  if (remaining) notes.push(`Yang masih beda: ${remaining.replace(/\.$/, "")}.`)
  return { ...result, note: notes.join(" ") }
}
