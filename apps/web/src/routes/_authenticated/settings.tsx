import { createFileRoute, useRouter } from '@tanstack/react-router'
import { AppearanceSection } from '@/components/settings/appearance-section'
import { DesktopSection } from '@/components/settings/desktop-section'
import { isDesktopApp } from '@/lib/desktop'
import { PasswordSection } from '@/components/settings/password-section'
import { ProfileSection } from '@/components/settings/profile-section'
import { SessionsSection } from '@/components/settings/sessions-section'
import { SubsonicSection } from '@/components/settings/subsonic-section'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import { loadApi } from '@/api/loader'

export type SettingsTab = 'general' | 'account' | 'client'

function sanitizeTab(raw: unknown): SettingsTab {
  if (raw === 'general' || raw === 'appearance') return 'general'
  if (
    raw === 'account' ||
    raw === 'profile' ||
    raw === 'password' ||
    raw === 'sessions'
  ) {
    return 'account'
  }
  if (raw === 'client' || raw === 'subsonic') return 'client'
  return 'general'
}

export const Route = createFileRoute('/_authenticated/settings')({
  validateSearch: (search: Record<string, unknown>): { tab?: SettingsTab } => ({
    tab: search.tab ? sanitizeTab(search.tab) : undefined,
  }),
  loader: async () =>
    loadApi('/settings', async (client) => {
      const [sessions, subsonicStatus, apiKeys] = await Promise.all([
        client.auth.listSessions(),
        client.auth.getSubsonicStatus(),
        client.auth.listApiKeys(),
      ])
      return {
        sessions,
        subsonicStatus,
        apiKeys,
        loadedAt: Date.now(),
      }
    }),
  component: SettingsPage,
})

function SettingsPage() {
  const { user } = Route.useRouteContext()
  const { sessions, subsonicStatus, apiKeys, loadedAt } = Route.useLoaderData()
  const { tab } = Route.useSearch()
  const router = useRouter()

  const activeTab: SettingsTab = tab ?? 'general'

  const handleTabChange = (nextValue: SettingsTab) => {
    void router.navigate({
      to: '/settings',
      search: { tab: nextValue },
      replace: true,
    })
  }

  return (
    <div className="flex flex-col gap-8">
      <ConnectedButtonGroup<SettingsTab>
        aria-label="设置分类"
        onValueChange={handleTabChange}
        value={activeTab}
      >
        <ConnectedButtonGroupItem value="general">
          通用
        </ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="account">
          账户
        </ConnectedButtonGroupItem>
        <ConnectedButtonGroupItem value="client">
          客户端
        </ConnectedButtonGroupItem>
      </ConnectedButtonGroup>

      {activeTab === 'general' && (
        <div className="flex flex-col gap-10">
          <AppearanceSection />
          {isDesktopApp() && <DesktopSection />}
        </div>
      )}

      {activeTab === 'account' && (
        <div className="flex flex-col gap-10">
          <ProfileSection user={user} />
          <PasswordSection />
          <SessionsSection sessions={sessions} />
        </div>
      )}

      {activeTab === 'client' && (
        <SubsonicSection
          apiKeys={apiKeys}
          loadedAt={loadedAt}
          subsonicStatus={subsonicStatus}
        />
      )}
    </div>
  )
}
