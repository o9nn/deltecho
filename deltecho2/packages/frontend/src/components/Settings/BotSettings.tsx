import React, { useId } from 'react'

import { getLogger } from '../../../../shared/logger'
import type { DesktopSettingsType } from '../../../../shared/shared-types'
import SettingsStoreInstance, {
  type SettingsStoreState,
} from '../../stores/settings'
import { RAGMemoryStore } from '../chat/RAGMemoryStore'
import Switch from '../Switch'

const log = getLogger('render/components/Settings/BotSettings')

type BotSetting = Extract<keyof DesktopSettingsType, `deepTreeEchoBot${string}`>

type Props = {
  settingsStore: SettingsStoreState
  onNavigateToAdvanced?: () => void
}

const TOGGLES: Array<{
  key: BotSetting
  title: string
  description: React.ReactNode
}> = [
  {
    key: 'deepTreeEchoBotVisionEnabled',
    title: 'Enable Vision Capabilities',
    description: (
      <>
        Lets the bot say what it sees in an image sent with <code>/vision</code>
        . The first use downloads a recognition model.
      </>
    ),
  },
  {
    key: 'deepTreeEchoBotWebAutomationEnabled',
    title: 'Enable Web Automation',
    description: (
      <>
        Lets people use <code>/search</code>, with a model from OpenAI or
        Anthropic, and <code>/screenshot</code>, in the desktop app.
      </>
    ),
  },
]

/**
 * Settings of the bot that answers messages (components/chat/DeepTreeEchoBot)
 */
export default function BotSettings({
  settingsStore,
  onNavigateToAdvanced,
}: Props) {
  const id = useId()
  const settings = settingsStore.desktopSettings
  const enabled = Boolean(settings.deepTreeEchoBotEnabled)

  // Going through the store lets the running bot notice the change
  const save = (key: BotSetting, value: string | boolean) => {
    SettingsStoreInstance.effect.setDesktopSetting(key, value)
  }

  const clearMemory = () => {
    if (
      !window.confirm(
        "Are you sure you want to clear all of Deep Tree Echo's memory? This action cannot be undone."
      )
    ) {
      return
    }
    RAGMemoryStore.getInstance().clearMemory()
    log.info('Bot memory cleared')
    window.alert('Memory has been cleared.')
  }

  const field = (
    key: BotSetting,
    label: string,
    placeholder: string,
    type: 'text' | 'password' = 'text'
  ) => (
    <div className='bot-setting-input'>
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        type={type}
        value={String(settings[key] ?? '')}
        onChange={event => save(key, event.target.value)}
        disabled={!enabled}
        placeholder={placeholder}
      />
    </div>
  )

  return (
    <div>
      <div className='bot-setting-item'>
        <div className='bot-setting-header'>
          <h3>Enable Deep Tree Echo Bot</h3>
          <Switch
            label='Enable Deep Tree Echo Bot'
            checked={enabled}
            onChange={value => save('deepTreeEchoBotEnabled', value)}
          />
        </div>
        <p className='setting-description'>
          When enabled, Deep Tree Echo automatically answers messages in your
          chats. It does not answer contact requests or other bots.
        </p>
      </div>

      <div className='bot-setting-item'>
        <h3>Language Model</h3>
        {field('deepTreeEchoBotApiKey', 'API Key:', 'Your API key', 'password')}
        {field(
          'deepTreeEchoBotApiEndpoint',
          'API Endpoint:',
          'https://api.openai.com/v1/chat/completions'
        )}
        {field(
          'deepTreeEchoBotModel',
          'Model:',
          'Leave empty for the usual one'
        )}
        <p className='setting-description'>
          Works with OpenAI, with Claude (
          <code>https://api.anthropic.com/v1/messages</code>), and with servers
          on this computer such as Ollama (
          <code>http://localhost:11434/v1/chat/completions</code>), which need a
          model name but no key. Messages in chats that the bot answers are sent
          to this service.
        </p>
      </div>

      <div className='bot-setting-item'>
        <h3>Bot Personality</h3>
        <textarea
          aria-label='Bot Personality'
          value={settings.deepTreeEchoBotPersonality ?? ''}
          onChange={event =>
            save('deepTreeEchoBotPersonality', event.target.value)
          }
          disabled={!enabled}
          rows={5}
          placeholder="Define the bot's personality and behavior..."
        />
        <p className='setting-description'>
          How Deep Tree Echo should respond to people.
        </p>
      </div>

      {TOGGLES.map(({ key, title, description }) => (
        <div className='bot-setting-item' key={key}>
          <div className='bot-setting-header'>
            <h3>{title}</h3>
            <Switch
              label={title}
              checked={Boolean(settings[key])}
              onChange={value => save(key, value)}
              disabled={!enabled}
            />
          </div>
          <p className='setting-description'>{description}</p>
        </div>
      ))}

      <div className='bot-setting-item'>
        <h3>Memory Management</h3>
        <button type='button' onClick={clearMemory}>
          Clear Memory
        </button>
        <p className='setting-description'>
          Deep Tree Echo keeps what was said in each chat on this computer, to
          follow the conversation.
        </p>
      </div>

      <div className='bot-setting-item'>
        <h3>Commands</h3>
        <p className='setting-description'>
          Send <code>/help</code> to the bot for the commands it knows.
        </p>
      </div>

      {onNavigateToAdvanced && (
        <div className='bot-setting-item'>
          <h3>Advanced Configuration</h3>
          <button
            type='button'
            className='advanced-settings-button'
            onClick={onNavigateToAdvanced}
            disabled={!enabled}
          >
            Advanced Settings
          </button>
          <p className='setting-description'>
            Specialized cognitive functions, parallel processing, and
            function-specific API keys.
          </p>
        </div>
      )}
    </div>
  )
}
