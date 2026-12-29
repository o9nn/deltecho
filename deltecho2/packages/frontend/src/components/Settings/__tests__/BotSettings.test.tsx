import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'

import BotSettings from '../BotSettings'
import SettingsStoreInstance from '../../../stores/settings'
import { RAGMemoryStore } from '../../chat/RAGMemoryStore'

jest.mock('../../../stores/settings', () => ({
  __esModule: true,
  default: { effect: { setDesktopSetting: jest.fn() } },
}))

const save = SettingsStoreInstance.effect.setDesktopSetting as jest.Mock

function show(changes: object = {}, props: object = {}) {
  const desktopSettings = {
    deepTreeEchoBotEnabled: true,
    deepTreeEchoBotPersonality: 'Test personality',
    deepTreeEchoBotApiKey: 'test-api-key',
    deepTreeEchoBotApiEndpoint: 'https://api.example.com',
    ...changes,
  }
  render(<BotSettings settingsStore={{ desktopSettings } as any} {...props} />)
}

describe('BotSettings', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    window.confirm = jest.fn().mockReturnValue(true)
    window.alert = jest.fn()
  })

  it('shows the current settings', () => {
    show()
    const input = (label: string) =>
      screen.getByLabelText<HTMLInputElement>(label)
    expect(input('Enable Deep Tree Echo Bot').checked).toBe(true)
    expect(screen.getByLabelText('API Key:')).toHaveValue('test-api-key')
    expect(input('API Key:').type).toBe('password')
    expect(screen.getByLabelText('API Endpoint:')).toHaveValue(
      'https://api.example.com'
    )
    expect(screen.getByLabelText('Bot Personality')).toHaveValue(
      'Test personality'
    )
  })

  it.each([
    ['API Key:', 'deepTreeEchoBotApiKey'],
    ['API Endpoint:', 'deepTreeEchoBotApiEndpoint'],
    ['Model:', 'deepTreeEchoBotModel'],
    ['Bot Personality', 'deepTreeEchoBotPersonality'],
  ])('saves %s through the store that the bot reads', (label, key) => {
    show()
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'new' } })
    expect(save).toHaveBeenCalledWith(key, 'new')
  })

  it('switches the bot on and off', () => {
    show({ deepTreeEchoBotEnabled: false })
    fireEvent.click(screen.getByLabelText('Enable Deep Tree Echo Bot'))
    expect(save).toHaveBeenCalledWith('deepTreeEchoBotEnabled', true)
  })

  it('only offers the main switch and clearing memory while the bot is off', () => {
    show({ deepTreeEchoBotEnabled: false })
    const usable = [
      ...screen.getAllByRole('checkbox'),
      ...screen.getAllByRole('textbox'),
      ...screen.getAllByRole('button'),
    ].filter(element => !(element as HTMLInputElement).disabled)
    expect(usable).toEqual([
      screen.getByLabelText('Enable Deep Tree Echo Bot'),
      screen.getByRole('button', { name: 'Clear Memory' }),
    ])
  })

  it('clears memory once confirmed', () => {
    const memory = RAGMemoryStore.getInstance()
    memory.addEntry({
      chatId: 1,
      messageId: 1,
      text: 'secret',
      timestamp: 0,
      sender: '',
      isOutgoing: false,
    })
    show()
    ;(window.confirm as jest.Mock).mockReturnValueOnce(false)
    fireEvent.click(screen.getByText('Clear Memory'))
    expect(memory.getAllMemory()).toHaveLength(1)
    fireEvent.click(screen.getByText('Clear Memory'))
    expect(memory.getAllMemory()).toEqual([])
  })

  it('leads to the advanced settings where there are any', () => {
    show()
    expect(screen.queryByText('Advanced Settings')).toBeNull()
    const onNavigateToAdvanced = jest.fn()
    show({}, { onNavigateToAdvanced })
    fireEvent.click(screen.getByText('Advanced Settings'))
    expect(onNavigateToAdvanced).toHaveBeenCalled()
  })
})
