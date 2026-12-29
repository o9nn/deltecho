import { DesktopSettingsType } from './shared-types.js'

/**
 * Every setting, the optional ones included: the browser version only stores
 * settings that are named here.
 */
type AllSettings = {
  [Key in keyof Required<DesktopSettingsType>]: DesktopSettingsType[Key]
}

export function getDefaultState(): AllSettings {
  /**
   * Persisted state. Must be JSON.
   */
  return {
    bounds: {},
    HTMLEmailWindowBounds: undefined,
    enterKeySends: false,
    notifications: true,
    showNotificationContent: true,
    locale: null, // if this is null, the system chooses the system language that electron reports
    credentials: undefined,
    lastAccount: undefined,
    enableAVCalls: false,
    enableBroadcastLists: false,
    enableChatAuditLog: false,
    enableOnDemandLocationStreaming: false,
    chatViewBgImg: undefined,
    lastChats: {},
    zoomFactor: 1,
    activeTheme: 'system',
    minimizeToTray: true,
    syncAllAccounts: true,
    lastSaveDialogLocation: undefined,
    experimentalEnableMarkdownInMessages: false,
    enableWebxdcDevTools: false,
    HTMLEmailAskForRemoteLoadingConfirmation: true,
    HTMLEmailAlwaysLoadRemoteContent: false,
    enableRelatedChats: false,
    deepTreeEchoBotEnabled: false,
    deepTreeEchoBotMemoryEnabled: false,
    deepTreeEchoBotPersonality: '',
    deepTreeEchoBotApiKey: '',
    deepTreeEchoBotApiEndpoint: '',
    deepTreeEchoBotVisionEnabled: false,
    deepTreeEchoBotWebAutomationEnabled: false,
    deepTreeEchoBotEmbodimentEnabled: false,
    deepTreeEchoBotPersonaState: '',
    deepTreeEchoBotMemories: '',
    deepTreeEchoBotReflections: '',
    deepTreeEchoBotCognitiveKeys: '',
    galleryImageKeepAspectRatio: false,
    useSystemUIFont: false,
    contentProtectionEnabled: false,
    isMentionsEnabled: true,
    autostart: true,
    deepTreeEchoBotModel: undefined,
    deepTreeEchoBotUseParallelProcessing: undefined,
    aiConnectors: undefined,
    aiMemories: undefined,
  }
}
