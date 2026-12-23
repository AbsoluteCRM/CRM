import { useEffect, useState } from 'react'
import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { ArrowRight, LogOut } from 'lucide-react'

import AuthShell, { AuthCard } from '#/components/auth/AuthShell'
import PasswordInput from '#/components/auth/PasswordInput'
import { Alert, Btn, Field, TextInput, btnClass } from '#/components/crm/ui'
import { useAuth } from '#/integrations/auth/context'
import { safeRedirectPath } from '#/lib/safe-redirect'

export const Route = createFileRoute('/sign-in')({
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  head: () => ({ meta: [{ title: 'Sign in · AbsoluteCRM' }] }),
  component: SignInPage,
  // In the main bundle, so signing out offline can still show this page.
  codeSplitGroupings: [],
})

function SignInPage() {
  const {
    user,
    isLoading,
    isAuthenticated,
    signInWithPassword,
    signOut,
    signOutWarning,
    leftBySignOut,
  } = useAuth()
  const navigate = useNavigate()
  const router = useRouter()
  const { redirect } = Route.useSearch()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    // After Sign out, the next person to sign in may be someone else.
    if (redirect && !isLoading && !isAuthenticated && leftBySignOut())
      void navigate({ to: '/sign-in', search: {}, replace: true })
  }, [redirect, isLoading, isAuthenticated, leftBySignOut, navigate])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    setIsSubmitting(true)
    const { error: authError } = await signInWithPassword(email, password)
    setIsSubmitting(false)
    if (authError) {
      setError(authError)
      return
    }
    // Where the visitor was going, such as a request from an alert email.
    router.history.push(safeRedirectPath(redirect) ?? '/dashboard')
  }

  return (
    <AuthShell>
      {isLoading ? (
        <p role="status" className="text-center text-sm text-(--ink-3)">
          Loading…
        </p>
      ) : isAuthenticated ? (
        <AuthCard
          title="You’re signed in"
          subtitle={
            <>
              Signed in as <strong>{user?.email}</strong>.
            </>
          }
        >
          <div className="flex flex-col gap-2">
            <Link
              to="/dashboard"
              className={btnClass('primary', 'lg', 'w-full')}
            >
              Go to dashboard <ArrowRight className="size-4" />
            </Link>
            <Btn
              variant="ghost"
              icon={LogOut}
              className="w-full"
              onClick={() => void signOut()}
            >
              Sign out
            </Btn>
          </div>
        </AuthCard>
      ) : (
        <AuthCard
          title="Welcome back"
          subtitle="Sign in to your AbsoluteCRM workspace."
          footer={
            <>
              New to AbsoluteCRM?{' '}
              <Link
                to="/sign-up"
                className="font-semibold text-(--leaf-700) underline-offset-4 hover:underline"
              >
                Start your free trial
              </Link>
            </>
          }
        >
          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {signOutWarning && <Alert title={signOutWarning} />}
            {error && (
              <Alert tone="danger" title="We couldn’t sign you in">
                {error}
              </Alert>
            )}
            <Field label="Email" htmlFor="email">
              <TextInput
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                required
                className="h-11"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field label="Password" htmlFor="password">
              <PasswordInput
                id="password"
                autoComplete="current-password"
                required
                minLength={6}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Btn
              type="submit"
              size="lg"
              className="mt-2 w-full"
              disabled={isSubmitting}
              iconRight={isSubmitting ? undefined : ArrowRight}
            >
              {isSubmitting ? 'Signing in…' : 'Sign in'}
            </Btn>
          </form>
        </AuthCard>
      )}
    </AuthShell>
  )
}
