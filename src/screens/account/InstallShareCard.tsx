import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { installLink } from '@/pwa/install'
import { Button, Card, Field, Input, QrCode } from '@/ui'
import { SettingsSection } from '@/screens/account/Preferences'

/**
 * The install address, for whoever is standing at the desk. It carries no secret — an athlete
 * still needs their own link to see anything — so, unlike an invite, it can stay on screen, be
 * printed and be sent to a group chat.
 */

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12 }

const mutedText: CSSProperties = {
  margin: 0,
  fontSize: 'var(--th-text-sm)',
  color: 'var(--th-muted)',
  lineHeight: 1.45,
}

export function InstallShareCard() {
  const { t } = useTranslation()
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const link = installLink()
  if (!link) return null

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied('yes')
    } catch {
      setCopied('no')
    }
  }

  async function share(value: string) {
    try {
      await navigator.share({ title: t('brand.name'), text: t('install.shareText'), url: value })
    } catch {
      // Cancelled, or refused. The link is still on screen to copy.
    }
  }

  return (
    <SettingsSection title={t('install.title')}>
      <Card>
        <div style={stack}>
          <p style={mutedText}>{t('install.shareHint')}</p>
          <QrCode text={link} label={t('install.qr')} />
          <Field label={t('install.link')}>
            <Input value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
          </Field>
          {canShare ? (
            <Button variant="secondary" block icon="share" onClick={() => void share(link)}>
              {t('athleteAccess.share')}
            </Button>
          ) : null}
          <Button variant="secondary" block icon="copy" onClick={() => void copy(link)}>
            {t('team.copyLink')}
          </Button>
          {copied ? (
            <p role="status" style={mutedText}>
              {t(copied === 'yes' ? 'team.linkCopied' : 'team.copyFailed')}
            </p>
          ) : null}
        </div>
      </Card>
    </SettingsSection>
  )
}
