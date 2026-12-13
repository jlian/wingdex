import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react'
import { useTheme } from 'next-themes'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Toaster } from '@/components/ui/sonner'
import { toast } from 'sonner'
import { MapPin, UserCircle } from '@phosphor-icons/react'
import { AppHeader, AppFooter } from '@/components/AppChrome'
import { BirdLogo } from '@/components/ui/bird-logo'
import { useWingDexData } from '@/hooks/use-wingdex-data'
import {
  bindPendingAccountMergeTarget,
  discardPendingAccountMergeToken,
  discardUnboundAccountMergeToken,
  finalizeAccountMerge,
  pendingAccountMergeToken,
} from '@/lib/account-merge'
import { getStableDevUserId } from '@/lib/dev-user'
import { authClient } from '@/lib/auth-client'
import { fetchWithLocalAuthRetry } from '@/lib/local-auth-fetch'
import { logClientFailure } from '@/lib/client-log'
import { getEmojiAvatarColor, emojiForBirdName, emojiAvatarDataUrl } from '@/lib/fun-names'
import { PHOTO_FILE_ACCEPT } from '@/lib/utils'
import { useAuthGate } from '@/hooks/use-auth-gate'
import type { OutingSortField, SortDir as OutingSortDir } from '@/components/pages/OutingsPage'
import type { SortField as WingDexSortField, SortDir as WingDexSortDir } from '@/components/pages/WingDexPage'

import HomePage from '@/components/pages/HomePage'

const OutingsPage = lazy(() => import('@/components/pages/OutingsPage'))
const WingDexPage = lazy(() => import('@/components/pages/WingDexPage'))
const SettingsPage = lazy(() => import('@/components/pages/SettingsPage'))
const TermsPage = lazy(() => import('@/components/pages/TermsPage'))
const PrivacyPage = lazy(() => import('@/components/pages/PrivacyPage'))
const loadAddPhotosFlow = () => import('@/components/flows/AddPhotosFlow')
const AddPhotosFlow = lazy(loadAddPhotosFlow)

interface UserInfo {
  name: string
  image: string
  email: string
  id: string
  isAnonymous: boolean
}

function isDevRuntime(): boolean {
  const host = window.location.hostname.toLowerCase()
  return host === 'localhost' || host === '127.0.0.1'
}

function getFallbackUser(): UserInfo {
  return {
    name: 'dev-user',
    image: '',
    email: 'dev@localhost',
    id: getStableDevUserId(),
    isAnonymous: false,
  }
}

/** Placeholder id used for a visitor that has no session yet. */
const GUEST_USER_ID = 'guest'

const SIGNUP_PROMPT_KEY = 'wingdex.signupPrompted'

function signupPromptKey(userId: string): string {
  return `${SIGNUP_PROMPT_KEY}.${userId}`
}

/**
 * The server names every anonymous account with a bird name and stores no
 * image, so the avatar is derived from that name rather than stored twice.
 */
function avatarForBirdName(name: string): string {
  return emojiAvatarDataUrl(emojiForBirdName(name))
}

/**
 * Identity used before any session exists. It lets AppContent mount so a
 * visitor can browse immediately, while no anonymous user has been created
 * on the server yet. It is `isAnonymous` so every existing auth gate keeps
 * treating it as "not signed in".
 */
function getGuestUser(): UserInfo {
  return {
    name: 'guest',
    image: '',
    email: '',
    id: isDevRuntime() ? getStableDevUserId() : GUEST_USER_ID,
    isAnonymous: true,
  }
}

// ─── URL Hash Router ──────────────────────────────────────

function parseHash(): { tab: string; subId?: string } {
  const hash = window.location.hash.slice(1)
  if (!hash) return { tab: 'home' }
  const [segment, ...rest] = hash.split('/')
  const subId = rest.length > 0 ? decodeURIComponent(rest.join('/')) : undefined
  if (['home', 'outings', 'wingdex', 'settings', 'terms', 'privacy'].includes(segment)) {
    return { tab: segment, subId }
  }
  return { tab: 'home' }
}

function useHashRouter() {
  const [route, setRoute] = useState(parseHash)
  const navigatingWithSubId = useRef(false)

  useEffect(() => {
    const onChange = () => {
      // popstate fires on browser back/forward, restore saved scroll position
      const saved = window.history.state?.scrollY
      setRoute(parseHash())
      if (typeof saved === 'number') {
        // Defer so the DOM renders the target view first
        requestAnimationFrame(() => window.scrollTo(0, saved))
      }
    }
    window.addEventListener('popstate', onChange)
    window.addEventListener('hashchange', onChange)
    return () => {
      window.removeEventListener('popstate', onChange)
      window.removeEventListener('hashchange', onChange)
    }
  }, [])

  // Clear the guard after each render
  useEffect(() => { navigatingWithSubId.current = false })

  const navigate = useCallback((tab: string, subId?: string) => {
    // Save current scroll position in the current history entry before navigating away
    window.history.replaceState({ scrollY: window.scrollY }, '')

    const hash = subId
      ? `#${tab}/${encodeURIComponent(subId)}`
      : tab === 'home' ? '' : `#${tab}`
    window.history.pushState(null, '', hash || window.location.pathname)
    if (subId) navigatingWithSubId.current = true
    setRoute({ tab, subId })
    // Scroll to top on forward navigation into a detail view
    if (subId) window.scrollTo(0, 0)
  }, [])

  const handleTabChange = useCallback((val: string) => {
    // Guard: if we just navigated with a subId, don't let onValueChange override it
    if (navigatingWithSubId.current) return
    navigate(val)
  }, [navigate])

  return { tab: route.tab, subId: route.subId, navigate, handleTabChange }
}

// ─── App ──────────────────────────────────────────────────

function App() {
  const sessionState = authClient.useSession()
  const session = sessionState.data
  const isSessionPending = sessionState.isPending
  const refetchSession = sessionState.refetch
  const anonBootstrapStarted = useRef(false)
  const anonBootstrapPromise = useRef<Promise<boolean> | null>(null)
  const hadSessionRef = useRef(false)
  const wasRealUserRef = useRef(false)
  const explicitSignOutRef = useRef(false)
  const accountMergePromiseRef = useRef<Promise<void> | null>(null)
  const accountMergeCheckedUserRef = useRef<string | null>(null)
  const [anonBootstrapFailed, setAnonBootstrapFailed] = useState(false)
  const [accountMergeState, setAccountMergeState] = useState<'idle' | 'finalizing' | 'failed'>('idle')
  // Only the first check matters: once the answer is known, later refetches keep
  // showing it rather than blanking the header again.
  const [sessionResolved, setSessionResolved] = useState(false)
  // Live above the blocksForAccountMerge gate so a batch picked during initial
  // session resolution survives the temporary AppContent unmount.
  const [showAddPhotos, setShowAddPhotos] = useState(false)
  const [pendingUploadFiles, setPendingUploadFiles] = useState<File[] | null>(null)
  const homeFileInputRef = useRef<HTMLInputElement>(null)
  const sessionUserRef = useRef(session?.user ?? null)
  sessionUserRef.current = session?.user ?? null
  const isSessionPendingRef = useRef(isSessionPending)
  isSessionPendingRef.current = isSessionPending
  const sessionWaitersRef = useRef<Array<() => void>>([])
  // Starts as a guest rather than null: with no BootShell, the app renders
  // immediately and a real session upgrades this in place when it resolves.
  const [user, setUser] = useState<UserInfo>(() => getGuestUser())

  useEffect(() => {
    if (!isSessionPending) {
      setSessionResolved(true)
      const waiters = sessionWaitersRef.current
      if (waiters.length > 0) {
        sessionWaitersRef.current = []
        for (const resolve of waiters) resolve()
      }
    }
  }, [isSessionPending])

  const fetchLinkedProviders = useCallback(async (): Promise<string[]> => {
    try {
      const response = await fetchWithLocalAuthRetry('/api/auth/linked-providers', {
        credentials: 'include',
      })
      if (!response.ok) return []
      const data = await response.json() as { providers?: string[] }
      return Array.isArray(data.providers) ? data.providers : []
    } catch {
      return []
    }
  }, [])

  // Surface OAuth redirect errors as a toast
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const error = params.get('error')
    if (!error) return
    discardPendingAccountMergeToken()
    const desc = params.get('error_description')
    toast.error(`Sign-in failed: ${error}${desc ? `, ${desc}` : ''}`)
    params.delete('error')
    params.delete('error_description')
    const clean = params.toString()
    const url = window.location.pathname + (clean ? `?${clean}` : '') + window.location.hash
    window.history.replaceState(null, '', url)
  }, [])

  useEffect(() => {
    if (session && session.user) {
      hadSessionRef.current = true
      anonBootstrapStarted.current = false
      anonBootstrapPromise.current = null
      const isAnon = Boolean((session.user as { isAnonymous?: boolean }).isAnonymous)
      wasRealUserRef.current = !isAnon

      setAnonBootstrapFailed(false)
      const name = session.user.name || session.user.email || 'user'
      setUser({
        id: session.user.id,
        name,
        image: isAnon ? avatarForBirdName(name) : (session.user.image || ''),
        email: session.user.email || '',
        isAnonymous: isAnon,
      })
      return
    }

    // Only reset bootstrap guard when transitioning from a real session
    // to no session (e.g. after sign-out).
    if (hadSessionRef.current) {
      if (wasRealUserRef.current && !explicitSignOutRef.current) {
        toast.info('Your session has expired. Please sign in again.')
        // Fall back to the guest view rather than an empty screen: the toast
        // explains what happened, and the app stays usable while they sign in.
        setUser(getGuestUser())
      }
      hadSessionRef.current = false
      wasRealUserRef.current = false
      explicitSignOutRef.current = false
      anonBootstrapStarted.current = false
      anonBootstrapPromise.current = null
    }

    // No session. Mount as a guest and defer anonymous sign-in to the first
    // action that needs a server-side identity (see ensureAnonymousSession).
    //
    // This applies while the session check is still in flight too. A returning
    // user is resolved as a guest for those few hundred milliseconds and then
    // upgraded in place when the check returns, which shows the app immediately
    // instead of holding a splash screen for every visitor.

    if (isDevRuntime()) {
      // Dev keeps its own fallback identity when the auth backend is dead.
      setUser(anonBootstrapFailed ? getFallbackUser() : getGuestUser())
      return
    }

    setUser(getGuestUser())
  }, [
    session,
    isSessionPending,
    anonBootstrapFailed,
  ])

  /**
   * Create the anonymous user on demand, at the first point a server-side
   * identity is actually required. Idempotent: concurrent callers await the
   * same in-flight promise, so only one anonymous user is ever minted.
   * Resolves true when a session exists (or already existed), false on
   * failure. On failure it sets `anonBootstrapFailed` and does not retry in a
   * loop, matching the previous on-load behavior.
   */
  const ensureAnonymousSession = useCallback(async (): Promise<boolean> => {
    // Wait for the initial session check so a returning user selecting photos
    // before getSession finishes does not trigger an anonymous sign-in.
    if (isSessionPendingRef.current) {
      await new Promise<void>((resolve) => {
        sessionWaitersRef.current.push(resolve)
      })
    }
    if (sessionUserRef.current) return true
    if (anonBootstrapPromise.current) return anonBootstrapPromise.current
    if (anonBootstrapStarted.current) return false
    if (anonBootstrapFailed) {
      // Auth backend unreachable, stop retrying to avoid a tight loop.
      // User must reload to reattempt.
      return false
    }

    anonBootstrapStarted.current = true
    let succeeded = false
    const inFlight = authClient.signIn.anonymous().then((result) => {
      if (result.error) {
        setAnonBootstrapFailed(true)
        return false
      }
      // Set user directly from sign-in response so AppContent keeps rendering
      // with the real id immediately and fires /api/data/all in parallel with
      // the auto-refetch get-session instead of waiting for it.
      const u = result.data?.user
      if (u) {
        const isAnon = Boolean((u as { isAnonymous?: boolean }).isAnonymous)
        const name = u.name || u.email || 'user'
        setUser({
          id: u.id,
          name,
          image: isAnon ? avatarForBirdName(name) : (u.image || ''),
          email: u.email || '',
          isAnonymous: isAnon,
        })
      }
      succeeded = true
      return true
    }).catch(() => {
      setAnonBootstrapFailed(true)
      anonBootstrapStarted.current = false
      if (isDevRuntime()) setUser(getFallbackUser())
      return false
    }).finally(() => {
      // Keep a successful readiness promise until useSession publishes the
      // session. Multiple first-write boundaries can run during that gap.
      if (!succeeded) anonBootstrapPromise.current = null
    })

    anonBootstrapPromise.current = inFlight
    return inFlight
  }, [anonBootstrapFailed])

  const openAddPhotosFlow = useCallback((files?: File[]) => {
    // No sign-up gate. Identification runs on-device, so an anonymous visitor
    // costs nothing to serve, and gating the core feature behind an account was
    // asking for commitment before showing any value. Signing up is now about
    // keeping the results: an anonymous account lives in one browser and is lost
    // when cookies are cleared, while a passkey makes it durable and portable.
    //
    // The flow still uploads and persists under a real user id, so the anonymous
    // account has to exist. Open the dialog first and create it in the
    // background: the first step is photo selection, which needs no identity,
    // and on a cold worker the round trip is slow enough to feel like a dead
    // click. If it fails, close again and surface the error.
    setPendingUploadFiles(files && files.length > 0 ? files : null)
    setShowAddPhotos(true)
    void ensureAnonymousSession().then((ok) => {
      if (!ok) {
        setShowAddPhotos(false)
        setPendingUploadFiles(null)
        toast.error('Could not start a session. Please try again.')
      }
    })
  }, [ensureAnonymousSession])

  const closeAddPhotosFlow = useCallback(() => {
    setShowAddPhotos(false)
    setPendingUploadFiles(null)
  }, [])

  const triggerHomeFilePicker = useCallback(() => {
    if (homeFileInputRef.current) {
      homeFileInputRef.current.click()
    } else {
      openAddPhotosFlow()
    }
  }, [openAddPhotosFlow])

  const resumeAccountMerge = useCallback(async () => {
    const mergeToken = pendingAccountMergeToken()
    if (accountMergePromiseRef.current) return accountMergePromiseRef.current
    setAccountMergeState('finalizing')
    if (mergeToken) {
      try {
        bindPendingAccountMergeTarget(user.id)
      } catch (error) {
        logClientFailure('auth/account-merge/target', error)
        setAccountMergeState('failed')
        return
      }
    }
    const promise = finalizeAccountMerge(mergeToken).then(async merged => {
      await refetchSession()
      accountMergeCheckedUserRef.current = user.id
      setAccountMergeState('idle')
      if (merged && !merged.promoted) {
        toast.success(`Added ${merged.outings} outings and ${merged.observations} sightings to your account`)
      }
    }).catch(error => {
      logClientFailure('auth/account-merge/finalize', error)
      setAccountMergeState('failed')
    }).finally(() => {
      accountMergePromiseRef.current = null
    })
    accountMergePromiseRef.current = promise
    return promise
  }, [refetchSession, user.id])

  useEffect(() => {
    if (user.isAnonymous) {
      accountMergeCheckedUserRef.current = null
      return
    }
    if (accountMergeCheckedUserRef.current !== user.id || pendingAccountMergeToken()) {
      void resumeAccountMerge()
    }
  }, [user.id, user.isAnonymous, resumeAccountMerge])

  useEffect(() => {
    if (!user || user.isAnonymous) return

    const params = new URLSearchParams(window.location.search)
    const provider = params.get('auth_provider')
    const source = params.get('auth_source')
    if (source !== 'social' || !['github', 'apple', 'google'].includes(provider ?? '')) return

    const finalizeSocialToast = async () => {
      const linkedProviders = await fetchLinkedProviders()
      const providerLabels: Record<string, string> = {
        github: 'GitHub',
        apple: 'Apple',
        google: 'Google',
      }
      const providerKey = provider as 'github' | 'apple' | 'google'
      const providerLabel = providerLabels[providerKey]
      const otherProviders = linkedProviders
        .filter((linkedProvider): linkedProvider is 'github' | 'apple' | 'google' => linkedProvider in providerLabels)
        .filter(linkedProvider => linkedProvider !== providerKey)
      const mergedIntoExistingAccount = linkedProviders.includes(providerKey) && otherProviders.length > 0

      if (mergedIntoExistingAccount) {
        const otherLabels = otherProviders.map(linkedProvider => providerLabels[linkedProvider])
        const mergedLabel = otherLabels.length === 1
          ? otherLabels[0]
          : 'existing'
        const accountLabel = mergedLabel === 'existing'
          ? 'Existing account'
          : `${mergedLabel} account`
        toast.success(`Signed in with ${providerLabel}. ${accountLabel} found and linked.`)
      } else {
        toast.success(`Signed in with ${providerLabel}.`)
      }

      params.delete('auth_provider')
      params.delete('auth_source')
      const clean = params.toString()
      const nextUrl = window.location.pathname + (clean ? `?${clean}` : '') + window.location.hash
      window.history.replaceState(null, '', nextUrl)
    }

    void finalizeSocialToast()
  }, [user, fetchLinkedProviders])

  const blocksForAccountMerge = !user.isAnonymous
    && (
      accountMergeCheckedUserRef.current !== user.id
      || accountMergeState !== 'idle'
      || pendingAccountMergeToken() !== null
    )
  const abandonAccountMerge = async () => {
    explicitSignOutRef.current = true
    setAccountMergeState('idle')
    await authClient.signOut()
  }

  // Keep the Home file input mounted above the loading and merge gates so a
  // native picker opened before session resolution still delivers onChange.
  return (
    <>
      {!showAddPhotos && (
        <input
          ref={homeFileInputRef}
          type="file"
          accept={PHOTO_FILE_ACCEPT}
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.target.files || [])
            event.target.value = ''
            if (files.length > 0) openAddPhotosFlow(files)
          }}
        />
      )}
      {blocksForAccountMerge ? (
        <main className="min-h-screen bg-background text-foreground grid place-items-center px-6">
          <div className="w-full max-w-sm space-y-5 text-center">
            <BirdLogo className="mx-auto h-14 w-14" />
            <div className="space-y-2">
              <h1 className="font-serif text-3xl font-semibold">Keeping your WingDex...</h1>
              {accountMergeState === 'failed' && (
                <p className="text-sm text-muted-foreground">
                  Your original sightings are safe. Retry to finish adding them to this account.
                </p>
              )}
            </div>
            {accountMergeState === 'failed' && (
              <div className="space-y-2">
                <button
                  type="button"
                  className="h-11 w-full bg-primary px-4 font-medium text-primary-foreground"
                  onClick={() => void resumeAccountMerge()}
                >
                  Retry
                </button>
                <button
                  type="button"
                  className="h-11 w-full border border-border px-4 font-medium"
                  onClick={() => void abandonAccountMerge()}
                >
                  Sign out
                </button>
              </div>
            )}
          </div>
        </main>
      ) : (
        // A guest is a placeholder identity with no server row, so data fetching waits
        // until a real session exists.
        <AppContent
          user={user}
          hasSession={Boolean(session?.user)}
          sessionResolved={sessionResolved}
          refetchSession={refetchSession}
          ensureAnonymousSession={ensureAnonymousSession}
          showAddPhotos={showAddPhotos}
          pendingUploadFiles={pendingUploadFiles}
          onOpenAddPhotos={openAddPhotosFlow}
          onCloseAddPhotos={closeAddPhotosFlow}
          onPickHomePhotos={triggerHomeFilePicker}
          onBeforeSignOut={() => { explicitSignOutRef.current = true; discardUnboundAccountMergeToken() }}
        />
      )}
    </>
  )
}

function AppContent({
  user,
  hasSession,
  sessionResolved,
  refetchSession,
  ensureAnonymousSession,
  showAddPhotos,
  pendingUploadFiles,
  onOpenAddPhotos,
  onCloseAddPhotos,
  onPickHomePhotos,
  onBeforeSignOut,
}: {
  user: UserInfo
  hasSession: boolean
  sessionResolved: boolean
  refetchSession: () => Promise<unknown>
  ensureAnonymousSession: () => Promise<boolean>
  showAddPhotos: boolean
  pendingUploadFiles: File[] | null
  onOpenAddPhotos: (files?: File[]) => void
  onCloseAddPhotos: () => void
  onPickHomePhotos: () => void
  onBeforeSignOut: () => void
}) {
  const { tab, subId, navigate, handleTabChange } = useHashRouter()
  const data = useWingDexData(user.id, { hasSession })

  // Everything an anonymous account holds is the user's own now, and it lives
  // only in this browser.
  const hasUnsavedSightings = user.isAnonymous
    && hasSession
    && (data.isLoading || data.outings.length > 0 || data.observations.length > 0)

  const { openSignIn, authGateModal } = useAuthGate({
    isAnonymous: user.isAnonymous,
    hasUnsavedSightings,
    onUpgraded: async () => {
      await refetchSession()
      navigate('home')
    },
  })

  const [wingDexSearchQuery, setWingDexSearchQuery] = useState('')
  const [wingDexSortField, setWingDexSortField] = useState<WingDexSortField>('date')
  const [wingDexSortDir, setWingDexSortDir] = useState<WingDexSortDir>('desc')
  const [outingsSearchQuery, setOutingsSearchQuery] = useState('')
  const [outingsSortField, setOutingsSortField] = useState<OutingSortField>('date')
  const [outingsSortDir, setOutingsSortDir] = useState<OutingSortDir>('desc')
  const { resolvedTheme } = useTheme()

  const prefetchAddPhotosFlow = useCallback(() => {
    void loadAddPhotosFlow()
    void import('@/lib/photo-utils')
    void import('@/lib/clustering')
  }, [])

  const handleAddPhotos = useCallback(() => {
    onOpenAddPhotos()
  }, [onOpenAddPhotos])

  const handleAddPhotosWithFiles = useCallback((files: File[]) => {
    onOpenAddPhotos(files)
  }, [onOpenAddPhotos])

  // Prompt to sign up exactly once, at the first save rather than the first
  // identification: saving is the moment there is something to lose. If they
  // decline, the avatar badge carries the message from then on.
  const promptSignupOnCloseRef = useRef<string | null>(null)

  const handleOutingSaved = useCallback(() => {
    if (!user.isAnonymous || !hasSession) return
    try {
      if (window.localStorage.getItem(signupPromptKey(user.id))) return
    } catch {
      // Without storage there is no way to remember a decline, and a prompt
      // that cannot promise "once" is worse than no prompt.
      return
    }
    promptSignupOnCloseRef.current = user.id
  }, [hasSession, user.id, user.isAnonymous])

  const handleCloseAddPhotos = useCallback(() => {
    onCloseAddPhotos()
    const promptedUserId = promptSignupOnCloseRef.current
    if (!promptedUserId) return
    promptSignupOnCloseRef.current = null
    try {
      window.localStorage.setItem(signupPromptKey(promptedUserId), '1')
    } catch {
      return
    }
    openSignIn()
  }, [onCloseAddPhotos, openSignIn])

  const handleSelectOuting = useCallback((id: string) => {
    navigate('outings', id)
  }, [navigate])

  const handleSelectOutingOptional = useCallback((id: string | null) => {
    navigate('outings', id ?? undefined)
  }, [navigate])

  const handleSelectSpecies = useCallback((name: string) => {
    navigate('wingdex', name)
  }, [navigate])

  const handleSelectSpeciesOptional = useCallback((name: string | null) => {
    navigate('wingdex', name ?? undefined)
  }, [navigate])

  const handleNavigate = useCallback((tab: string) => {
    navigate(tab)
  }, [navigate])

  const toggleWingDexSort = useCallback((field: WingDexSortField) => {
    if (wingDexSortField === field) {
      setWingDexSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))
      return
    }

    setWingDexSortField(field)
    setWingDexSortDir(field === 'name' || field === 'family' ? 'asc' : 'desc')
  }, [wingDexSortField])

  const toggleOutingsSort = useCallback((field: OutingSortField) => {
    if (outingsSortField === field) {
      setOutingsSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'))
      return
    }

    setOutingsSortField(field)
    setOutingsSortDir(field === 'name' ? 'asc' : 'desc')
  }, [outingsSortField])

  // Sync <meta name="theme-color"> with current theme (#17)
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      meta.setAttribute('content', resolvedTheme === 'dark' ? '#1b211d' : '#f4efe6')
    }
  }, [resolvedTheme])

  // Settings stays behind sign-up. Identification is free, but keeping and
  // moving data (import, export, passkeys, profile) is what an account is for.
  useEffect(() => {
    if (user.isAnonymous && tab === 'settings') {
      navigate('home')
    }
  }, [user.isAnonymous, tab, navigate])

  useEffect(() => {
    let idleCallbackId: number | null = null
    let timeoutId: number | null = null

    if (typeof window.requestIdleCallback === 'function') {
      idleCallbackId = window.requestIdleCallback(() => {
        prefetchAddPhotosFlow()
      })
    } else {
      timeoutId = window.setTimeout(() => {
        prefetchAddPhotosFlow()
      }, 300)
    }

    return () => {
      if (idleCallbackId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleCallbackId)
      }
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId)
      }
    }
  }, [prefetchAddPhotosFlow])

  const navItems = [
    { value: 'wingdex', label: 'WingDex', icon: BirdLogo },
    { value: 'outings', label: 'Outings', icon: MapPin },
  ]
  const avatarColorClass = getEmojiAvatarColor(user.image)
  const isEmojiAvatar = avatarColorClass.length > 0

  return (
    <div className="min-h-dvh bg-background flex flex-col">
      <Toaster position="bottom-center" />

      <Tabs value={tab} onValueChange={handleTabChange} activationMode="manual" className="flex-1 flex flex-col">
        {/* ── Top header, fixed at top so iOS Safari doesn't invalidate
              the compositor layer during programmatic scrollTo jumps ── */}
        <AppHeader onHome={() => navigate('home')}>

              {/* Nav tabs, WingDex + Outings (Home via logo, Settings via avatar) */}
              <TabsList className="flex bg-transparent gap-1 sm:gap-2 h-14 sm:h-15 p-0 rounded-none">
                {navItems.map(item => (
                  <TabsTrigger
                    key={item.value}
                    value={item.value}
                    onClick={() => {
                      if (item.value === tab && subId) navigate(item.value)
                    }}
                    className="relative flex items-center gap-1.5 h-full px-3 sm:px-4 rounded-none border-0 bg-transparent text-sm font-medium shadow-none cursor-pointer transition-colors
                      data-[state=active]:bg-transparent data-[state=active]:shadow-none data-[state=active]:text-foreground
                      data-[state=inactive]:text-muted-foreground hover:text-foreground
                      after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:bg-transparent after:transition-colors
                      data-[state=active]:after:bg-primary
                      press-feel-tab"
                  >
                    <item.icon size={17} />
                    {item.label}
                  </TabsTrigger>
                ))}
              </TabsList>

              {/* Right side: generic icon until an account exists, then the bird avatar */}
              <div className="flex items-center gap-3">
                {!sessionResolved ? (
                  // A returning user would otherwise be shown the logged-out
                  // button for the length of the session check. Hold the slot
                  // instead of guessing wrong, and keep the body painting.
                  <div className="h-8 w-8" aria-hidden="true" />
                ) : !hasSession ? (
                  <button
                    onClick={() => openSignIn()}
                    className="inline-flex items-center justify-center rounded-md text-primary cursor-pointer press-feel-light h-8 w-8"
                    aria-label="Log in"
                    title="Log in"
                  >
                    <UserCircle size={26} weight="duotone" />
                  </button>
                ) : (
                  <button
                    onClick={user.isAnonymous ? () => openSignIn() : () => navigate('settings')}
                    className="relative cursor-pointer press-feel"
                    aria-label={user.isAnonymous ? 'Log in' : 'Settings'}
                    title={user.isAnonymous ? 'Log in' : undefined}
                  >
                    <Avatar className={`h-8 w-8 ${avatarColorClass || 'bg-muted'}`}>
                      <AvatarImage
                        src={user.image}
                        alt={user.isAnonymous ? '' : user.name}
                        className={isEmojiAvatar ? 'scale-[0.65] object-contain' : 'object-cover'}
                      />
                      <AvatarFallback className="bg-muted text-muted-foreground text-xs">{user.name[0].toUpperCase()}</AvatarFallback>
                    </Avatar>
                    {hasUnsavedSightings && (
                      <span
                        role="status"
                        aria-label="These sightings are only on this device"
                        title="These sightings are only on this device"
                        className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-yellow-400 ring-2 ring-background"
                      />
                    )}
                  </button>
                )}
              </div>
        </AppHeader>

        {/* ── Main content ────────────────────────────────── */}
        <main className="w-full max-w-3xl mx-auto pb-8 flex-1">
          {tab === 'home' && (
            <TabsContent value="home" className="mt-0">
              <HomePage
                data={data}
                onAddPhotos={handleAddPhotos}
                onAddPhotosWithFiles={handleAddPhotosWithFiles}
                onPickPhotos={onPickHomePhotos}
                onAddPhotosIntent={prefetchAddPhotosFlow}
                onSelectOuting={handleSelectOuting}
                onSelectSpecies={handleSelectSpecies}
                onNavigate={handleNavigate}
              />
            </TabsContent>
          )}

          {tab === 'outings' && (
            <TabsContent value="outings" className="mt-0">
              <Suspense fallback={null}>
                <OutingsPage
                  data={data}
                  selectedOutingId={subId ?? null}
                  onSelectOuting={handleSelectOutingOptional}
                  onSelectSpecies={handleSelectSpecies}
                  searchQuery={outingsSearchQuery}
                  onSearchQueryChange={setOutingsSearchQuery}
                  sortField={outingsSortField}
                  sortDir={outingsSortDir}
                  onToggleSort={toggleOutingsSort}
                />
              </Suspense>
            </TabsContent>
          )}

          {tab === 'wingdex' && (
            <TabsContent value="wingdex" className="mt-0">
              <Suspense fallback={null}>
                <WingDexPage
                  data={data}
                  selectedSpecies={subId ?? null}
                  onSelectSpecies={handleSelectSpeciesOptional}
                  onSelectOuting={handleSelectOuting}
                  onAddPhotos={handleAddPhotos}
                  onAddPhotosIntent={prefetchAddPhotosFlow}
                  searchQuery={wingDexSearchQuery}
                  onSearchQueryChange={setWingDexSearchQuery}
                  sortField={wingDexSortField}
                  sortDir={wingDexSortDir}
                  onToggleSort={toggleWingDexSort}
                />
              </Suspense>
            </TabsContent>
          )}

          {tab === 'settings' && (
            <TabsContent value="settings" className="mt-0">
              <Suspense fallback={null}>
                <SettingsPage
                  data={data}
                  user={user}
                  onSignIn={openSignIn}
                  onSignedOut={() => { onBeforeSignOut(); navigate('home') }}
                  onProfileUpdated={refetchSession}
                />
              </Suspense>
            </TabsContent>
          )}

          {tab === 'terms' && (
            <TabsContent value="terms" className="mt-0">
              <Suspense fallback={null}>
                <TermsPage />
              </Suspense>
            </TabsContent>
          )}

          {tab === 'privacy' && (
            <TabsContent value="privacy" className="mt-0">
              <Suspense fallback={null}>
                <PrivacyPage />
              </Suspense>
            </TabsContent>
          )}
        </main>
      </Tabs>

      {authGateModal}

      {showAddPhotos && (
        <Suspense fallback={null}>
          <AddPhotosFlow
            data={data}
            initialFiles={pendingUploadFiles ?? undefined}
            sessionResolved={sessionResolved}
            onClose={handleCloseAddPhotos}
            onOutingSaved={handleOutingSaved}
            ensureSessionReady={ensureAnonymousSession}
            userId={user.id}
          />
        </Suspense>
      )}

      {/* Preview deployments may use production bundles, so hostname - not
          build mode - decides whether commit diagnostics are useful. */}
      <AppFooter diagnostics={__GIT_HASH__ && window.location.hostname !== 'wingdex.app' ? `(${__GIT_BRANCH__}@${__GIT_HASH__})` : ''} />

    </div>
  )
}

export default App
