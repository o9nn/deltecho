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
    galleryImageKeepAspectRatio: false,
    useSystemUIFont: false,
    contentProtectionEnabled: false,
    isMentionsEnabled: true,
    autostart: true,
    // Deep Tree Echo Bot settings
    deepTreeEchoBotEnabled: false,
    deepTreeEchoBotEnableAsMainUser: false,
    deepTreeEchoBotMemoryEnabled: false,
    deepTreeEchoBotVisionEnabled: false,
    deepTreeEchoBotWebAutomationEnabled: false,
    deepTreeEchoBotEmbodimentEnabled: false,
    deepTreeEchoBotApiKey: undefined,
    deepTreeEchoBotApiEndpoint: undefined,
    deepTreeEchoBotModel: undefined,
    deepTreeEchoBotPersonality: undefined,
    deepTreeEchoBotUseParallelProcessing: undefined,
    deepTreeEchoBotPersonaState: undefined,
    deepTreeEchoBotMemories: undefined,
    deepTreeEchoBotReflections: undefined,
    deepTreeEchoBotCognitiveKeys: undefined,
    aiConnectors: undefined,
    aiMemories: undefined,
  }
}
