import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../components/ui/PageHeader';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { sessionQuery } from './api';
import { ChangePasswordForm } from './ChangePasswordForm';
import { EmailChangeForm } from './EmailChangeForm';
import { ProfileForm } from './ProfileForm';
import { SessionsList } from './SessionsList';
import { SettingsSection } from './SettingsSection';

export function AccountPage() {
  const { data: user, isPending } = useQuery(sessionQuery());

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="Settings"
        description="Your profile, sign-in details and active sessions."
      />
      {isPending ? (
        <SkeletonRows rows={4} label="Loading settings" />
      ) : (
        <div className="space-y-8">
          {user ? (
            <>
              <SettingsSection
                id="profile"
                title="Profile"
                description="How you appear to other members of your projects."
              >
                <ProfileForm user={user} />
              </SettingsSection>
              <SettingsSection
                id="email"
                title="Email address"
                description="Used to sign in and for notifications. Changing it asks for your password and a confirmation from the new inbox."
              >
                <EmailChangeForm user={user} />
              </SettingsSection>
            </>
          ) : null}
          <SettingsSection
            id="change-password"
            title="Password"
            description="Changing it signs you out on every other device."
          >
            <ChangePasswordForm />
          </SettingsSection>
          <SettingsSection
            id="sessions"
            title="Sessions"
            description="Devices where you are signed in. Revoking one signs it out immediately."
          >
            <SessionsList />
          </SettingsSection>
        </div>
      )}
    </div>
  );
}
