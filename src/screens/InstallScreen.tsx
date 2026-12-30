import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { installDevice, isInAppBrowser, type InstallDevice } from '@/domain/device'
import { installLink, promptInstall, useInstallState } from '@/pwa/install'
import { Button, Card, Icon, Screen, Segmented, type IconName } from '@/ui'

/**
 * `/install` — the one address the gym hands to everybody. Public, and the same for a trainer
 * and an athlete: it is one app, and the account decides what it shows.
 *
 * It opens on the reader's own device. Someone standing at the desk with a phone in hand
 * should not have to find their row in a table of phones.
 */

const titleStyle: CSSProperties = { fontSize: 'var(--th-text-2xl)', margin: 0 }

const bodyText: CSSProperties = { margin: 0, fontSize: 'var(--th-text-base)', lineHeight: 1.45 }

const mutedText: CSSProperties = {
  margin: 0,
  fontSize: 'var(--th-text-sm)',
  color: 'var(--th-muted)',
  lineHeight: 1.45,
}

const stack: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 10 }

const subheading: CSSProperties = { margin: 0, fontSize: 'var(--th-text-base)', fontWeight: 600 }

const steps: CSSProperties = {
  listStyle: 'none',
  margin: 0,
  padding: 0,
  display: 'flex',
  flexDirection: 'column',
  gap: 16,
}

const stepNumber: CSSProperties = {
  flex: '0 0 auto',
  width: 28,
  height: 28,
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: '1px solid var(--th-brand)',
  color: 'var(--th-brand)',
  fontSize: 'var(--th-text-sm)',
  fontWeight: 600,
}

const openLink: CSSProperties = {
  color: 'var(--th-signal)',
  fontWeight: 600,
  alignSelf: 'flex-start',
  minHeight: 44,
  display: 'flex',
  alignItems: 'center',
}

/** The icon beside a step is the one the reader is looking for on their own screen. */
const STEP_ICONS: Record<InstallDevice, readonly (IconName | null)[]> = {
  ios: ['share', 'plus', 'check'],
  android: [null, 'download', 'check'],
  desktop: [null, 'download', 'check'],
}

export function InstallScreen() {
  const { t } = useTranslation()
  const state = useInstallState()
  const own = installDevice(navigator.userAgent, navigator.maxTouchPoints)
  const [device, setDevice] = useState<InstallDevice>(own)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  const link = installLink()
  const trapped = state !== 'installed' && isInAppBrowser(navigator.userAgent)

  const header = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <img src="/brand/logo-512.png" alt="" width={64} height={64} />
      <div>
        <h1 className="display" style={titleStyle}>
          {t('install.title')}
        </h1>
        <p style={{ ...mutedText, marginTop: 4 }}>{t('install.subtitle')}</p>
      </div>
    </div>
  )

  async function copy() {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link)
      setCopied('yes')
    } catch {
      setCopied('no')
    }
  }

  return (
    <Screen label={t('install.title')} header={header}>
      {state === 'installed' ? (
        <Card>
          <div role="status" style={stack}>
            <h2 style={subheading}>{t('install.installed')}</h2>
            <p style={mutedText}>{t('install.installedHint')}</p>
          </div>
        </Card>
      ) : null}

      {trapped ? (
        <Card>
          <div role="status" style={stack}>
            <h2 style={{ ...subheading, color: 'var(--th-danger)' }}>
              {t(own === 'ios' ? 'install.inAppIos' : 'install.inAppAndroid')}
            </h2>
            <p style={mutedText}>{t('install.inAppHint')}</p>
            {link ? (
              <>
                <Button variant="secondary" block icon="copy" onClick={() => void copy()}>
                  {t('team.copyLink')}
                </Button>
                {/* Selectable text, for the web view that refuses the clipboard. */}
                <p style={{ ...mutedText, overflowWrap: 'anywhere', userSelect: 'all' }}>{link}</p>
              </>
            ) : null}
            {copied ? (
              <p role="status" style={mutedText}>
                {t(copied === 'yes' ? 'team.linkCopied' : 'team.copyFailed')}
              </p>
            ) : null}
          </div>
        </Card>
      ) : null}

      {state === 'ready' ? (
        <Button variant="primary" block icon="download" onClick={() => void promptInstall()}>
          {t('install.button')}
        </Button>
      ) : null}

      <Segmented<InstallDevice>
        label={t('install.device')}
        value={device}
        options={[
          { value: 'ios', label: t('install.ios') },
          { value: 'android', label: t('install.android') },
          { value: 'desktop', label: t('install.desktop') },
        ]}
        onChange={setDevice}
      />

      <Card>
        <ol style={steps} aria-label={t('install.steps')}>
          {STEP_ICONS[device].map((icon, index) => (
            <li key={`${device}-${index}`} style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <span aria-hidden="true" style={stepNumber}>
                {index + 1}
              </span>
              <span style={{ ...bodyText, flex: 1, paddingTop: 3 }}>
                {t(`install.${device}Step${(index + 1) as 1 | 2 | 3}`)}
              </span>
              {icon ? (
                <span aria-hidden="true" style={{ color: 'var(--th-muted)', paddingTop: 3 }}>
                  <Icon name={icon} size={22} />
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      </Card>

      <Card tone="flat">
        <div style={stack}>
          <h2 style={subheading}>{t('install.thenTitle')}</h2>
          <p style={bodyText}>
            <strong>{t('install.athlete')}</strong> {t('install.athleteBody')}
          </p>
          <p style={bodyText}>
            <strong>{t('install.trainer')}</strong> {t('install.trainerBody')}
          </p>
          {device === 'ios' ? <p style={mutedText}>{t('install.iosSignIn')}</p> : null}
        </div>
      </Card>

      <Link to="/" style={openLink}>
        {t('install.open')}
      </Link>
    </Screen>
  )
}
