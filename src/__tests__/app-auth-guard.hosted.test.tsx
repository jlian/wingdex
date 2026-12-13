/**
 * @vitest-environment jsdom
 * @vitest-environment-options {"url":"https://wingdex.app/"}
 */

import { render } from '@testing-library/react'
import { fireEvent, screen, waitFor } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockUseSession = vi.fn()
const mockSignInAnonymous = vi.fn()
const mockAddPhotosFlow = vi.fn()

vi.mock('@/lib/auth-client', () => ({
  authClient: {
    useSession: () => mockUseSession(),
    signIn: {
      anonymous: () => mockSignInAnonymous(),
      social: vi.fn(),
    },
  },
}))

vi.mock('@/hooks/use-wingdex-data', () => ({
  useWingDexData: () => ({
    photos: [],
    outings: [],
    observations: [],
    dex: [],
  }),
}))

vi.mock('@/components/ui/tabs', () => ({
  Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TabsTrigger: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
  TabsContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

vi.mock('@/lib/fun-names', () => ({
  generateBirdName: () => 'test-bird-name',
  getEmojiAvatarColor: () => '',
  emojiForBirdName: () => '🐦',
  emojiAvatarDataUrl: () => 'data:image/svg+xml;utf8,bird',
}))

vi.mock('@/components/ui/avatar', () => ({
  Avatar: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AvatarImage: () => null,
  AvatarFallback: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}))

vi.mock('@/components/ui/sonner', () => ({
  Toaster: () => null,
}))

vi.mock('@phosphor-icons/react', () => ({
  House: () => <span>House</span>,
  List: () => <span>List</span>,
  Bird: () => <span>Bird</span>,
  Gear: () => <span>Gear</span>,
  MapPin: () => <span>MapPin</span>,
  GithubLogo: () => <span>GithubLogo</span>,
  AppleLogo: () => <span>AppleLogo</span>,
  UserCircle: () => <span>UserCircle</span>,
  Key: () => <span>Key</span>,
  PlusCircle: () => <span>PlusCircle</span>,
  UserPlus: () => <span>UserPlus</span>,
  ArrowsClockwise: () => <span>ArrowsClockwise</span>,
  ArrowLeft: () => <span>ArrowLeft</span>,
}))

vi.mock('@/components/pages/HomePage', () => ({
  default: ({ onAddPhotosWithFiles }: { onAddPhotosWithFiles?: (files: File[]) => void }) => (
    <div>
      HomePage
      {onAddPhotosWithFiles && (
        <button
          type="button"
          onClick={() => onAddPhotosWithFiles([new File(['img'], 'robin.jpg', { type: 'image/jpeg' })])}
        >
          Pick batch
        </button>
      )}
    </div>
  ),
}))

vi.mock('@/components/pages/OutingsPage', () => ({
  default: () => <div>OutingsPage</div>,
}))

vi.mock('@/components/pages/WingDexPage', () => ({
  default: () => <div>WingDexPage</div>,
}))

vi.mock('@/components/pages/SettingsPage', () => ({
  default: () => <div>SettingsPage</div>,
}))

vi.mock('@/components/flows/AddPhotosFlow', () => ({
  default: (props: { initialFiles?: File[]; userId: string }) => {
    mockAddPhotosFlow(props)
    return (
      <div data-testid="add-photos-flow">
        {props.userId}:{props.initialFiles?.map(file => file.name).join(',') ?? ''}
      </div>
    )
  },
}))

vi.mock('@/hooks/use-auth-gate', () => ({
  useAuthGate: () => ({
    requireAuth: (cb: () => void) => cb(),
    openSignIn: vi.fn(),
    authGateModal: null,
  }),
}))

describe('App auth guard (hosted runtime)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockUseSession.mockReturnValue({ data: null, isPending: false, refetch: vi.fn() })
    mockSignInAnonymous.mockResolvedValue({ error: null })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ providers: ['github'] }),
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders the app immediately for a visitor with no session', async () => {
    // No splash screen: registration no longer needs a session up front, so a
    // visitor browses as a guest and the anonymous account is created only when
    // something actually needs one.
    const { default: App } = await import('@/App')
    render(<App />)

    expect(await screen.findByText('HomePage')).toBeInTheDocument()
  })

  it('renders the app while the hosted session check is still in flight', async () => {
    // A returning user is treated as a guest for the few hundred milliseconds
    // the check takes, then upgraded in place. Showing the app beats holding a
    // splash screen for every visitor to cover that window.
    mockUseSession.mockReturnValue({ data: null, isPending: true, refetch: vi.fn() })

    const { default: App } = await import('@/App')
    render(<App />)

    expect(await screen.findByText('HomePage')).toBeInTheDocument()
  })

  it('renders app content when hosted session is present', async () => {
    mockUseSession.mockReturnValue({
      data: {
        user: {
          id: 'user-123',
          name: 'octocat',
          image: '',
          email: 'octocat@example.com',
        },
      },
      isPending: false,
      refetch: vi.fn(),
    })

    const { default: App } = await import('@/App')
    render(<App />)

    expect(await screen.findByText('HomePage')).toBeInTheDocument()
  })

  it('renders app content for anonymous session (demo-first)', async () => {
    mockUseSession.mockReturnValue({
      data: { user: { id: 'anon-1', name: 'anon', image: '', email: '', isAnonymous: true } },
      isPending: false,
      refetch: vi.fn(),
    })

    const { default: App } = await import('@/App')
    render(<App />)

    // Anonymous users see the app (demo-first UX)
    expect(await screen.findByText('HomePage')).toBeInTheDocument()
    // Log-in entry point should be visible in the header
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument()
  })

  it('preserves photos selected before initial session resolution across the merge gate', async () => {
    mockAddPhotosFlow.mockClear()
    mockSignInAnonymous.mockClear()
    const refetch = vi.fn().mockResolvedValue(undefined)
    mockUseSession.mockReturnValue({ data: null, isPending: true, refetch })

    const { default: App } = await import('@/App')
    const { rerender } = render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Pick batch' }))
    expect(mockSignInAnonymous).not.toHaveBeenCalled()

    // Session resolves to a returning registered user, briefly passing through
    // blocksForAccountMerge (which unmounts and remounts AppContent).
    mockUseSession.mockReturnValue({
      data: {
        user: {
          id: 'user-123',
          name: 'octocat',
          image: '',
          email: 'octocat@example.com',
          isAnonymous: false,
        },
      },
      isPending: false,
      refetch,
    })
    rerender(<App />)

    await waitFor(() => {
      expect(screen.getByTestId('add-photos-flow')).toHaveTextContent('user-123:robin.jpg')
    })
    expect(mockSignInAnonymous).not.toHaveBeenCalled()
  })

  it('keeps the Home file input mounted across session resolution and the merge gate', async () => {
    mockAddPhotosFlow.mockClear()
    mockSignInAnonymous.mockClear()
    const refetch = vi.fn().mockResolvedValue(undefined)
    mockUseSession.mockReturnValue({ data: null, isPending: true, refetch })

    const { default: App } = await import('@/App')
    const { rerender } = render(<App />)

    const inputBefore = document.querySelector<HTMLInputElement>('input[type="file"]')
    expect(inputBefore).not.toBeNull()

    // Simulate the returning user's session resolving while the native picker is open.
    mockUseSession.mockReturnValue({
      data: {
        user: {
          id: 'user-123',
          name: 'octocat',
          image: '',
          email: 'octocat@example.com',
          isAnonymous: false,
        },
      },
      isPending: false,
      refetch,
    })
    rerender(<App />)

    // Wait for the merge gate to finish and AppContent to remount.
    await screen.findByText('HomePage')
    expect(document.querySelector('input[type="file"]')).toBe(inputBefore)

    // Files selected afterward still deliver onChange through the same input.
    fireEvent.change(inputBefore!, {
      target: { files: [new File(['img'], 'heron.jpg', { type: 'image/jpeg' })] },
    })

    await waitFor(() => {
      expect(screen.getByTestId('add-photos-flow')).toHaveTextContent('user-123:heron.jpg')
    })
    expect(mockSignInAnonymous).not.toHaveBeenCalled()
  })
})
