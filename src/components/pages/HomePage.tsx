import { useEffect, useMemo, useRef, useState } from 'react'
import {
  MapPin, ArrowRight
} from '@phosphor-icons/react'
import { BirdLogo } from '@/components/ui/bird-logo'
import { UploadIdentifyButton } from '@/components/ui/upload-identify-button'
import { WikiBirdThumbnail } from '@/components/ui/wiki-bird-thumbnail'
import { ListRow } from '@/components/ui/list-row'
import { cn, getDisplayName, PHOTO_FILE_ACCEPT } from '@/lib/utils'
import { formatStoredDate } from '@/lib/timezone'
import type { WingDexDataStore } from '@/hooks/use-wingdex-data'

interface HomePageProps {
  data: WingDexDataStore
  onAddPhotos: () => void
  onAddPhotosWithFiles?: (files: File[]) => void
  isUploadOpen?: boolean
  onAddPhotosIntent?: () => void
  onSelectOuting: (id: string) => void
  onSelectSpecies: (name: string) => void
  onNavigate: (tab: string) => void
}

export default function HomePage({
  data,
  onAddPhotos,
  onAddPhotosWithFiles,
  isUploadOpen = false,
  onAddPhotosIntent,
  onSelectOuting,
  onSelectSpecies,
  onNavigate,
}: HomePageProps) {
  const { outings, dex } = data
  const [highlightOutingId, setHighlightOutingId] = useState<string | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const dragCounterRef = useRef(0)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let timeoutId: number | null = null

    const applyOutingHighlight = () => {
      const highlighted = window.sessionStorage.getItem('home:highlightOutingId')
      if (!highlighted) return

      window.sessionStorage.removeItem('home:highlightOutingId')
      setHighlightOutingId(highlighted)
      if (timeoutId) window.clearTimeout(timeoutId)
      timeoutId = window.setTimeout(() => setHighlightOutingId(null), 2500)
    }

    applyOutingHighlight()
    window.addEventListener('home:highlightOuting', applyOutingHighlight)

    return () => {
      window.removeEventListener('home:highlightOuting', applyOutingHighlight)
      if (timeoutId) window.clearTimeout(timeoutId)
    }
  }, [outings.length])

  const recentOutings = useMemo(() =>
    outings
      .slice()
      .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
      .slice(0, 5),
    [outings]
  )
  const recentSpecies = useMemo(() =>
    dex
      .slice()
      .sort((a, b) => new Date(b.firstSeenDate).getTime() - new Date(a.firstSeenDate).getTime())
      .slice(0, 6),
    [dex]
  )

  const newThisMonth = useMemo(() => {
    const now = new Date()
    const thisMonthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    return dex.filter(entry => {
      const dateStr = entry.addedDate || entry.firstSeenDate
      return new Date(dateStr) >= thisMonthStart
    }).length
  }, [dex])

  const totalPhotos = data.photos.length

  if (data.isLoading) {
    return <div className="px-4 sm:px-6 py-10 max-w-3xl mx-auto" aria-hidden="true" />
  }

  if (dex.length === 0) {
    const submitFiles = (files: File[]) => {
      if (files.length === 0) return
      if (onAddPhotosWithFiles) {
        onAddPhotosWithFiles(files)
      } else {
        onAddPhotos()
      }
    }

    const openPicker = () => {
      onAddPhotosIntent?.()
      if (onAddPhotosWithFiles && fileInputRef.current) {
        fileInputRef.current.click()
      } else {
        onAddPhotos()
      }
    }

    return (
      <div className="px-4 sm:px-6 pt-12 sm:pt-16 pb-8 max-w-xl mx-auto text-center space-y-8">
        <div className="space-y-3">
          <div className="flex justify-center">
            <BirdLogo size={72} variant="color" className="dark:hidden" />
            <BirdLogo size={72} variant="color-dark" className="hidden dark:block" />
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-foreground tracking-tight leading-tight">
            Got bird pics?
          </h1>
          <p className="text-sm sm:text-base text-muted-foreground leading-relaxed max-w-sm mx-auto text-balance">
            Drop a batch from your walk to ID birds and start your life list.
          </p>
        </div>

        <div className="space-y-3">
          <div
            data-testid="home-dropzone"
            onClick={openPicker}
            onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }}
            onDragEnter={e => {
              e.preventDefault()
              dragCounterRef.current += 1
              setIsDragOver(true)
              onAddPhotosIntent?.()
            }}
            onDragLeave={e => {
              e.preventDefault()
              dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
              if (dragCounterRef.current === 0) setIsDragOver(false)
            }}
            onDrop={e => {
              e.preventDefault()
              dragCounterRef.current = 0
              setIsDragOver(false)
              submitFiles(Array.from(e.dataTransfer.files || []))
            }}
            className={cn(
              'group relative rounded-lg border border-dashed px-6 py-10 sm:py-12 flex flex-col items-center justify-center gap-3.5 cursor-pointer transition-colors',
              isDragOver
                ? 'border-primary bg-primary/[0.06]'
                : 'border-border bg-card/65 hover:border-primary/60 hover:bg-card',
            )}
          >
            {/* Subtle camera viewfinder corner ticks */}
            <span aria-hidden="true" className="pointer-events-none absolute top-2.5 left-2.5 w-3 h-3 border-t-[1.5px] border-l-[1.5px] border-primary/40 rounded-tl-[2px] transition-colors group-hover:border-primary/70" />
            <span aria-hidden="true" className="pointer-events-none absolute top-2.5 right-2.5 w-3 h-3 border-t-[1.5px] border-r-[1.5px] border-primary/40 rounded-tr-[2px] transition-colors group-hover:border-primary/70" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 left-2.5 w-3 h-3 border-b-[1.5px] border-l-[1.5px] border-primary/40 rounded-bl-[2px] transition-colors group-hover:border-primary/70" />
            <span aria-hidden="true" className="pointer-events-none absolute bottom-2.5 right-2.5 w-3 h-3 border-b-[1.5px] border-r-[1.5px] border-primary/40 rounded-br-[2px] transition-colors group-hover:border-primary/70" />

            <UploadIdentifyButton
              onClick={(e) => {
                e.stopPropagation()
                openPicker()
              }}
              onIntent={onAddPhotosIntent}
            />
            <p className="text-xs text-muted-foreground">
              {isDragOver ? 'Drop photos to begin' : 'or drop photos here'}
            </p>
            {!isUploadOpen && (
              <input
                ref={fileInputRef}
                type="file"
                accept={PHOTO_FILE_ACCEPT}
                multiple
                className="hidden"
                onClick={e => e.stopPropagation()}
                onChange={e => {
                  const files = Array.from(e.target.files || [])
                  e.target.value = ''
                  submitFiles(files)
                }}
              />
            )}
          </div>

          <p className="text-xs text-muted-foreground/80">
            Runs on your device · photos aren&apos;t stored
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="pb-8">
      {/* ── Hero ─────────────────────────────────────── */}
      <div className="px-4 sm:px-6 pt-8 sm:pt-10 max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-4 pb-6 border-b border-border/70">
          <div>
            <p className="font-serif text-5xl sm:text-6xl font-semibold text-foreground tracking-tight tabular-nums leading-none">
              {dex.length}
            </p>
            <p className="font-serif text-lg sm:text-xl text-muted-foreground italic mt-1">
              species observed
            </p>
            <p className="text-xs text-muted-foreground mt-1.5 tabular-nums">
              {outings.length} {outings.length === 1 ? 'outing' : 'outings'} logged
            </p>
          </div>
          <UploadIdentifyButton onClick={onAddPhotos} onIntent={onAddPhotosIntent} />
        </div>
      </div>

      {/* ── Recent Species ─────────────────────────────── */}
      <div className="px-4 sm:px-6 space-y-8 pt-6 max-w-3xl mx-auto">
        {recentSpecies.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-baseline justify-between">
              <h3 className="font-serif text-lg font-semibold text-foreground">
                Recent Species
              </h3>
              {dex.length > 6 && (
                <button
                  onClick={() => onNavigate('wingdex')}
                  className="text-xs text-primary flex items-center gap-1 font-medium cursor-pointer press-feel-light"
                >
                  View all {dex.length}
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {recentSpecies.map(entry => (
                <SpeciesCard
                  key={entry.id}
                  speciesName={entry.speciesName}
                  commonName={entry.commonName}
                  date={entry.addedDate || entry.firstSeenDate}
                  onClick={() => onSelectSpecies(entry.id)}
                />
              ))}
            </div>
          </section>
        )}

        {/* ── Recent Outings ─────────────────────────────── */}
        {recentOutings.length > 0 && (
          <section className="space-y-2">
            <div className="flex items-baseline justify-between">
              <h3 className="font-serif text-lg font-semibold text-foreground">
                Recent Outings
              </h3>
              {outings.length > 5 && (
                <button
                  onClick={() => onNavigate('outings')}
                  className="text-xs text-primary flex items-center gap-1 font-medium cursor-pointer press-feel-light"
                >
                  View all {outings.length}
                  <ArrowRight size={12} />
                </button>
              )}
            </div>
            <div>
              {recentOutings.map(outing => {
                const observations = data.getOutingObservations(outing.id)
                const confirmed = observations.filter(
                  obs => obs.certainty === 'confirmed'
                )

                return (
                  <ListRow
                    key={outing.id}
                    className={highlightOutingId === outing.id ? 'bg-primary/10 ring-1 ring-primary/40' : undefined}
                    icon={<MapPin size={16} className="text-muted-foreground/60" />}
                    onClick={() => onSelectOuting(outing.id)}
                  >
                    <p className="font-serif font-semibold text-sm text-foreground truncate">
                      {outing.locationName || 'Outing'}
                    </p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {formatStoredDate(outing.startTime)} · {confirmed.length} species
                    </p>
                    {confirmed.length > 0 && (
                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                        {confirmed.slice(0, 3).map(obs => getDisplayName(obs.speciesName)).join(', ')}
                        {confirmed.length > 3 && ` +${confirmed.length - 3}`}
                      </p>
                    )}
                  </ListRow>
                )
              })}
            </div>
          </section>
        )}

      </div>
    </div>
  )
}

function SpeciesCard({ speciesName, commonName, date, onClick }: { speciesName: string; commonName?: string; date: string; onClick: () => void }) {
  const displayName = commonName ?? getDisplayName(speciesName)

  return (
    <button
      className="relative overflow-hidden rounded-md ring-1 ring-inset ring-black/10 dark:ring-white/10 cursor-pointer press-feel text-left aspect-square"
      onClick={onClick}
    >
      <WikiBirdThumbnail speciesName={speciesName} alt={displayName} className="rounded-md" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent rounded-md" />
      <p className="absolute bottom-0 left-0 right-0 px-2 py-1.5 text-xs font-medium text-white/95 leading-tight line-clamp-2">
        {displayName}
      </p>
    </button>
  )
}
