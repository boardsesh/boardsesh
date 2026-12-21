'use client';

import { useEffect, useRef, useState, useId } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogContent from '@mui/material/DialogContent';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Typography from '@mui/material/Typography';
import TextField from '@mui/material/TextField';
import InputAdornment from '@mui/material/InputAdornment';
import Stack from '@mui/material/Stack';
import MuiDivider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import LockOutlined from '@mui/icons-material/LockOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import Favorite from '@mui/icons-material/Favorite';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import { signInWithSessionIntent as signIn } from '@/app/lib/auth/web-session-events';
import { isAuthBackendUnavailable } from '@boardsesh/auth-protocol/client-errors';
import { useTranslation } from 'react-i18next';
import SocialLoginButtons from '@/app/components/auth/social-login-buttons';
import { useEmailVerification } from '@/app/components/auth/email-verification-prompt';
import { RegisterFields } from '@/app/components/auth/register-fields';
import { FormShell, FormSection, FormField, FormActions, focusFirstInvalidAfterRender } from '@/app/components/form';
import {
  initialLoginValues,
  initialRegisterValues,
  validateLoginFields,
  validateRegisterFields,
  type LoginErrors,
  type RegisterErrors,
} from '@/app/components/auth/validate-fields';
import { TabPanel } from '@/app/components/ui/tab-panel';
import { useSnackbar } from '@/app/components/providers/snackbar-provider';
import { generateRandomUsername } from '@/app/lib/generate-username';

type AuthModalProps = {
  open: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  title?: string;
  description?: string;
  /** Forwarded to the OAuth buttons; they default to '/' when it's absent. */
  callbackUrl?: string;
};

export default function AuthModal({ open, onClose, onSuccess, title, description, callbackUrl }: AuthModalProps) {
  const { t } = useTranslation('auth');
  const resolvedTitle = title ?? t('modal.title');
  const resolvedDescription = description ?? t('modal.description');
  const [loginValues, setLoginValues] = useState(initialLoginValues);
  const [loginErrors, setLoginErrors] = useState<LoginErrors>({});
  const [loginServerError, setLoginServerError] = useState<string | null>(null);
  const [registerValues, setRegisterValues] = useState(initialRegisterValues);
  const [registerErrors, setRegisterErrors] = useState<RegisterErrors>({});
  const [registerServerError, setRegisterServerError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);
  const [registerLoading, setRegisterLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('login');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const { showMessage } = useSnackbar();
  const loginFormId = useId();
  const registerFormId = useId();
  const verification = useEmailVerification();
  const activeAttempt = useRef(0);

  // The provider retains this dialog after dismissal. A late response must
  // never send another email, reveal the prior address or close a new dialog.
  useEffect(
    () => () => {
      ++activeAttempt.current;
    },
    [open],
  );

  function abandonAttempt() {
    ++activeAttempt.current;
    setLoginLoading(false);
    setRegisterLoading(false);
  }

  const handleLogin = async () => {
    setLoginServerError(null);
    const errors = validateLoginFields(loginValues, t);
    setLoginErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalidAfterRender(loginFormId);
      return;
    }

    const attempt = ++activeAttempt.current;
    try {
      setLoginLoading(true);

      const result = await signIn('credentials', {
        email: loginValues.email,
        password: loginValues.password,
        redirect: false,
      });

      if (activeAttempt.current !== attempt) {
        return;
      }
      if (verification.intercept(result, loginValues.email)) {
        setLoginValues(initialLoginValues);
        return;
      }
      if (result?.error) {
        setLoginServerError(
          isAuthBackendUnavailable(result.error) ? t('login.toasts.authFailed') : t('login.toasts.invalidCredentials'),
        );
      } else if (result?.ok) {
        showMessage(t('login.toasts.loggedIn'), 'success');
        setLoginValues(initialLoginValues);
        setLoginErrors({});
        onClose();
        onSuccess?.();
      }
    } catch (error) {
      // A thrown signIn (network down, server unreachable) must not leave the
      // form frozen with no feedback — surface it like the auth-error path.
      if (activeAttempt.current !== attempt) {
        return;
      }
      console.error('Login error:', error);
      setLoginServerError(t('login.toasts.authFailed'));
    } finally {
      if (activeAttempt.current === attempt) {
        setLoginLoading(false);
      }
    }
  };

  const handleRegister = async () => {
    setRegisterServerError(null);
    const errors = validateRegisterFields(registerValues, t);
    setRegisterErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalidAfterRender(registerFormId);
      return;
    }

    const attempt = ++activeAttempt.current;
    try {
      setRegisterLoading(true);

      // Generate random username if name is empty
      const name = registerValues.name.trim() || generateRandomUsername();

      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: registerValues.email,
          password: registerValues.password,
          name: name,
        }),
      });

      const data = await response.json();
      if (activeAttempt.current !== attempt) {
        return;
      }

      if (!response.ok) {
        setRegisterServerError(
          isAuthBackendUnavailable(data.error)
            ? t('login.toasts.authFailed')
            : data.error || t('login.toasts.registrationFailed'),
        );
        return;
      }

      // Check if email verification is required
      if (data.requiresVerification) {
        verification.registered(registerValues.email, data);
        setLoginValues(initialLoginValues);
        setRegisterValues(initialRegisterValues);
        setRegisterErrors({});
        return;
      }

      // Email verification disabled - auto-login after successful registration
      showMessage(t('login.toasts.accountCreated'), 'success');

      const loginResult = await signIn('credentials', {
        email: registerValues.email,
        password: registerValues.password,
        redirect: false,
      });

      if (activeAttempt.current !== attempt) {
        return;
      }
      if (verification.intercept(loginResult, registerValues.email)) {
        setRegisterValues(initialRegisterValues);
        return;
      }
      if (loginResult?.ok) {
        setRegisterValues(initialRegisterValues);
        setRegisterErrors({});
        onClose();
        onSuccess?.();
      } else {
        setActiveTab('login');
        setLoginValues((prev) => ({ ...prev, email: registerValues.email }));
        if (isAuthBackendUnavailable(loginResult?.error)) {
          setLoginServerError(t('login.toasts.authFailed'));
        } else {
          showMessage(t('login.toasts.loginAfterCreate'), 'info');
        }
      }
    } catch (error) {
      if (activeAttempt.current !== attempt) {
        return;
      }
      console.error('Registration error:', error);
      setRegisterServerError(t('login.toasts.registrationFailedRetry'));
    } finally {
      if (activeAttempt.current === attempt) {
        setRegisterLoading(false);
      }
    }
  };

  const handleCancel = () => {
    abandonAttempt();
    setActiveTab('login');
    setShowLoginPassword(false);
    verification.clear();
    setLoginValues(initialLoginValues);
    setLoginErrors({});
    setLoginServerError(null);
    setRegisterValues(initialRegisterValues);
    setRegisterErrors({});
    setRegisterServerError(null);
    onClose();
  };

  const prompt = verification.prompt((email) => {
    setActiveTab('login');
    setLoginValues({ ...initialLoginValues, email });
  });
  if (prompt) {
    return (
      <Dialog open={open} onClose={handleCancel} maxWidth="xs" fullWidth>
        <DialogContent>{prompt}</DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onClose={handleCancel} maxWidth="xs" fullWidth>
      <DialogContent>
        <Stack spacing={3} sx={{ width: '100%' }}>
          <Stack spacing={1} sx={{ width: '100%', textAlign: 'center' }}>
            <Favorite sx={{ fontSize: 32, color: 'var(--color-error)', mx: 'auto' }} />
            <Typography variant="body2" component="span" fontWeight={600} sx={{ fontSize: 18 }}>
              {resolvedTitle}
            </Typography>
            <Typography variant="body2" component="span" color="text.secondary">
              {resolvedDescription}
            </Typography>
          </Stack>

          <Tabs
            value={activeTab}
            onChange={(_, selectedTab) => {
              abandonAttempt();
              setActiveTab(selectedTab);
              // Errors belong to the submit that produced them — don't
              // resurface stale ones after a tab round-trip.
              setLoginServerError(null);
              setRegisterServerError(null);
              setLoginErrors({});
              setRegisterErrors({});
            }}
            centered
          >
            <Tab label={t('login.tabs.signIn')} value="login" />
            <Tab label={t('login.tabs.signUp')} value="register" />
          </Tabs>

          <TabPanel value={activeTab} index="login">
            <FormShell
              id={loginFormId}
              onSubmit={(e) => {
                e.preventDefault();
                void handleLogin();
              }}
              error={loginServerError}
              maxWidth={false}
            >
              <FormSection>
                <FormField label={t('login.fields.email')} htmlFor="login_email" error={loginErrors.email}>
                  {(field) => (
                    <TextField
                      id={field.id}
                      type="email"
                      autoComplete="username"
                      placeholder={t('login.placeholders.email')}
                      fullWidth
                      value={loginValues.email}
                      onChange={(e) => {
                        setLoginValues((prev) => ({ ...prev, email: e.target.value }));
                        if (loginErrors.email) {
                          setLoginErrors((prev) => ({ ...prev, email: undefined }));
                        }
                        if (loginServerError) {
                          setLoginServerError(null);
                        }
                      }}
                      error={Boolean(field.error)}
                      slotProps={{
                        input: {
                          startAdornment: (
                            <InputAdornment position="start">
                              <MailOutlined />
                            </InputAdornment>
                          ),
                        },
                        htmlInput: { autoCapitalize: 'none', 'aria-describedby': field.describedBy },
                      }}
                    />
                  )}
                </FormField>

                <FormField label={t('login.fields.password')} htmlFor="login_password" error={loginErrors.password}>
                  {(field) => (
                    <TextField
                      id={field.id}
                      type={showLoginPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      placeholder={t('login.placeholders.password')}
                      fullWidth
                      value={loginValues.password}
                      onChange={(e) => {
                        setLoginValues((prev) => ({ ...prev, password: e.target.value }));
                        if (loginErrors.password) {
                          setLoginErrors((prev) => ({ ...prev, password: undefined }));
                        }
                        if (loginServerError) {
                          setLoginServerError(null);
                        }
                      }}
                      error={Boolean(field.error)}
                      slotProps={{
                        input: {
                          startAdornment: (
                            <InputAdornment position="start">
                              <LockOutlined />
                            </InputAdornment>
                          ),
                          endAdornment: (
                            <InputAdornment position="end">
                              <IconButton
                                aria-label={
                                  showLoginPassword ? t('login.a11y.hidePassword') : t('login.a11y.showPassword')
                                }
                                onClick={() => setShowLoginPassword(!showLoginPassword)}
                                onMouseDown={(e) => e.preventDefault()}
                                edge="end"
                                size="small"
                                tabIndex={-1}
                              >
                                {showLoginPassword ? <VisibilityOff /> : <Visibility />}
                              </IconButton>
                            </InputAdornment>
                          ),
                        },
                        htmlInput: { 'aria-describedby': field.describedBy },
                      }}
                    />
                  )}
                </FormField>
              </FormSection>

              <FormActions submitLabel={t('login.submit.signIn')} submitting={loginLoading} layout="stacked" />
            </FormShell>
          </TabPanel>

          <TabPanel value={activeTab} index="register">
            <FormShell
              id={registerFormId}
              onSubmit={(e) => {
                e.preventDefault();
                void handleRegister();
              }}
              error={registerServerError}
              maxWidth={false}
            >
              <RegisterFields
                values={registerValues}
                errors={registerErrors}
                onFieldChange={(field, input) => {
                  setRegisterValues((prev) => ({ ...prev, [field]: input }));
                  setRegisterErrors((prev) => ({ ...prev, [field]: undefined }));
                  setRegisterServerError(null);
                }}
              />

              <FormActions submitLabel={t('login.submit.signUp')} submitting={registerLoading} layout="stacked" />
            </FormShell>
          </TabPanel>

          <MuiDivider sx={{ margin: '8px 0' }}>
            <Typography variant="body2" component="span" color="text.secondary">
              {t('login.divider')}
            </Typography>
          </MuiDivider>

          <SocialLoginButtons callbackUrl={callbackUrl} />
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
