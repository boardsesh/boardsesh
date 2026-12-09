'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import MenuItem from '@mui/material/MenuItem';
import MuiButton from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import MuiTypography from '@mui/material/Typography';
import { GYM_HOURS_MAX_LENGTH } from '@boardsesh/shared-schema';
import MapLocationPicker from '@/app/components/board-entity/map-location-picker';

export type GymFormFieldValues = {
  name: string;
  slug?: string;
  description: string;
  /** Free-text opening hours. */
  hours?: string;
  address: string;
  website: string;
  contactEmail: string;
  contactPhone: string;
  isPublic: boolean;
  isListed?: boolean;
  latitude: number | null;
  longitude: number | null;
};

export type GymFormLocationValues = {
  name: string;
  latitude: number | null;
  longitude: number | null;
};

type GymFormProps = {
  title: string;
  submitLabel: string;
  initialValues: GymFormFieldValues;
  showSlugField?: boolean;
  showHoursField?: boolean;
  onSubmit: (values: GymFormFieldValues) => Promise<void>;
  onCancel?: () => void;
  /**
   * Optional slot rendered just above the action buttons, fed the live name +
   * coordinates. The create flow uses it to surface "this gym might already
   * exist" dedup suggestions.
   */
  renderSuggestions?: (values: GymFormLocationValues) => React.ReactNode;
  /** Reports whether any field diverges from its initial value. */
  onDirtyChange?: (isDirty: boolean) => void;
};

export default function GymForm({
  title,
  submitLabel,
  initialValues,
  showSlugField = false,
  showHoursField = false,
  onSubmit,
  onCancel,
  renderSuggestions,
  onDirtyChange,
}: GymFormProps) {
  const { t } = useTranslation('boards');
  const [name, setName] = useState(initialValues.name);
  const [slug, setSlug] = useState(initialValues.slug ?? '');
  const [description, setDescription] = useState(initialValues.description);
  const [hours, setHours] = useState(initialValues.hours ?? '');
  const [address, setAddress] = useState(initialValues.address);
  const [website, setWebsite] = useState(initialValues.website);
  const [contactEmail, setContactEmail] = useState(initialValues.contactEmail);
  const [contactPhone, setContactPhone] = useState(initialValues.contactPhone);
  const resolveInitialVisibility = (): string => {
    if (!initialValues.isPublic) {
      return 'private' as const;
    }
    if (initialValues.isListed === false) {
      return 'unlisted' as const;
    }
    return 'public' as const;
  };
  const initialVisibility = resolveInitialVisibility();
  const [visibility, setVisibility] = useState(initialVisibility);
  const [latitude, setLatitude] = useState<number | null>(initialValues.latitude);
  const [longitude, setLongitude] = useState<number | null>(initialValues.longitude);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Report unsaved edits so a host (the manage console's Profile tab) can guard
  // tab switches behind a discard confirmation. Report clean on unmount so a
  // confirmed navigation doesn't leave a stale dirty flag.
  const isDirty =
    name !== initialValues.name ||
    slug !== (initialValues.slug ?? '') ||
    description !== initialValues.description ||
    hours !== (initialValues.hours ?? '') ||
    address !== initialValues.address ||
    website !== initialValues.website ||
    contactEmail !== initialValues.contactEmail ||
    contactPhone !== initialValues.contactPhone ||
    visibility !== initialVisibility ||
    latitude !== initialValues.latitude ||
    longitude !== initialValues.longitude;

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      await onSubmit({
        name: name.trim(),
        slug: slug.trim() || undefined,
        description: description.trim(),
        hours: hours.trim(),
        address: address.trim(),
        website: website.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
        isPublic: visibility !== 'private',
        // An older payload can omit this field. Saving another field must
        // preserve that server-side listing choice rather than re-list it.
        isListed: visibility === initialVisibility ? initialValues.isListed : visibility === 'public',
        latitude,
        longitude,
      });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Box component="form" onSubmit={handleSubmit} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <MuiTypography variant="h6">{title}</MuiTypography>

      <TextField
        label={t('gymForm.fields.name')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        fullWidth
        size="small"
        placeholder={t('gymForm.placeholders.name')}
        inputProps={{ maxLength: 100 }}
      />

      {showSlugField && (
        <TextField
          label={t('gymForm.fields.slug')}
          value={slug}
          onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
          fullWidth
          size="small"
          helperText={`boardsesh.com/gym/${slug || '...'}`}
        />
      )}

      <TextField
        label={t('gymForm.fields.description')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        fullWidth
        size="small"
        multiline
        minRows={2}
        maxRows={4}
        placeholder={t('gymForm.placeholders.description')}
        slotProps={{ htmlInput: { maxLength: 500 } }}
      />

      {showHoursField && (
        <TextField
          label={t('gymForm.fields.hours')}
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          fullWidth
          size="small"
          multiline
          minRows={2}
          maxRows={6}
          placeholder={t('gymForm.placeholders.hours')}
          helperText={t('gymForm.helpers.hours')}
          // Same constant the backend validator enforces, so the two can't drift.
          slotProps={{ htmlInput: { maxLength: GYM_HOURS_MAX_LENGTH } }}
        />
      )}

      <TextField
        label={t('gymForm.fields.address')}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        fullWidth
        size="small"
        placeholder={t('gymForm.placeholders.address')}
        slotProps={{ htmlInput: { maxLength: 300 } }}
      />

      <MapLocationPicker
        latitude={latitude}
        longitude={longitude}
        onChange={(lat, lng) => {
          setLatitude(lat);
          setLongitude(lng);
        }}
      />

      <TextField
        label={t('gymForm.fields.website')}
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        fullWidth
        size="small"
        type="url"
        placeholder={t('gymForm.placeholders.website')}
        helperText={t('gymForm.helpers.website')}
        slotProps={{ htmlInput: { maxLength: 500 } }}
      />

      <TextField
        label={t('gymForm.fields.contactEmail')}
        value={contactEmail}
        onChange={(e) => setContactEmail(e.target.value)}
        fullWidth
        size="small"
        type="email"
        placeholder={t('gymForm.placeholders.contactEmail')}
        slotProps={{ htmlInput: { maxLength: 200 } }}
      />

      <TextField
        label={t('gymForm.fields.contactPhone')}
        value={contactPhone}
        onChange={(e) => setContactPhone(e.target.value)}
        fullWidth
        size="small"
        placeholder={t('gymForm.placeholders.contactPhone')}
        slotProps={{ htmlInput: { maxLength: 30 } }}
      />

      <TextField
        select
        label={t('gymForm.fields.visibility')}
        value={visibility}
        onChange={(event) => setVisibility(event.target.value)}
        size="small"
        fullWidth
        helperText={t('gymForm.helpers.visibility')}
      >
        <MenuItem value="public">{t('gymForm.visibility.public')}</MenuItem>
        <MenuItem value="unlisted">{t('gymForm.visibility.unlisted')}</MenuItem>
        <MenuItem value="private">{t('gymForm.visibility.private')}</MenuItem>
      </TextField>

      {renderSuggestions?.({ name: name.trim(), latitude, longitude })}

      <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', mt: 1 }}>
        {onCancel && (
          <MuiButton variant="text" onClick={onCancel} disabled={isSubmitting}>
            {t('gymForm.actions.cancel')}
          </MuiButton>
        )}
        <MuiButton type="submit" variant="contained" disabled={isSubmitting || !name.trim()}>
          {isSubmitting ? <CircularProgress size={20} color="inherit" /> : submitLabel}
        </MuiButton>
      </Box>
    </Box>
  );
}
