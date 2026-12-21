'use client';

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import IconButton from '@mui/material/IconButton';
import InputAdornment from '@mui/material/InputAdornment';
import TextField from '@mui/material/TextField';
import PersonOutlined from '@mui/icons-material/PersonOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import MailOutlined from '@mui/icons-material/MailOutlined';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import { FormSection, FormField } from '@/app/components/form';
import type { RegisterErrors, RegisterValues } from './validate-fields';

type RegisterFieldsProps = {
  values: RegisterValues;
  errors: RegisterErrors;
  onFieldChange: (name: keyof RegisterValues, input: string) => void;
};

export function RegisterFields({ values, errors, onFieldChange }: RegisterFieldsProps) {
  const { t } = useTranslation('auth');
  const [visible, setVisible] = useState({ password: false, confirmPassword: false });

  return (
    <FormSection>
      {(['name', 'email', 'password', 'confirmPassword'] as const).map((name) => {
        const secret = name === 'password' || name === 'confirmPassword';
        const hidden = secret && !visible[name];
        const defaultType = name === 'email' ? 'email' : 'text';
        const fieldType = hidden ? 'password' : defaultType;
        const autoComplete = secret ? 'new-password' : name;
        const Icon = {
          name: PersonOutlined,
          email: MailOutlined,
          password: LockOutlined,
          confirmPassword: LockOutlined,
        }[name];
        const toggleLabel = {
          password: hidden ? t('login.a11y.showPassword') : t('login.a11y.hidePassword'),
          confirmPassword: hidden ? t('login.a11y.showConfirmPassword') : t('login.a11y.hideConfirmPassword'),
        };
        // i18n-keep auth:login.fields.name
        // i18n-keep auth:login.fields.confirmPassword
        // i18n-keep auth:login.placeholders.name
        // i18n-keep auth:login.placeholders.confirmPassword
        return (
          <FormField key={name} label={t(`login.fields.${name}`)} error={errors[name]}>
            {(field) => (
              <TextField
                id={field.id}
                type={fieldType}
                autoComplete={autoComplete}
                placeholder={
                  name === 'password' ? t('login.placeholders.passwordWithMin') : t(`login.placeholders.${name}`)
                }
                fullWidth
                value={values[name]}
                onChange={(event) => onFieldChange(name, event.target.value)}
                error={Boolean(field.error)}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <Icon />
                      </InputAdornment>
                    ),
                    endAdornment: secret && (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label={toggleLabel[name]}
                          onClick={() => setVisible((previous) => ({ ...previous, [name]: !previous[name] }))}
                          onMouseDown={(event) => event.preventDefault()}
                          edge="end"
                          size="small"
                        >
                          {hidden ? <Visibility /> : <VisibilityOff />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  },
                  htmlInput: {
                    autoCapitalize: name === 'email' ? 'none' : undefined,
                    'aria-describedby': field.describedBy,
                  },
                }}
              />
            )}
          </FormField>
        );
      })}
    </FormSection>
  );
}
