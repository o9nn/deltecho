import { InfernoKernel } from '@deltachat-desktop/inferno-kernel'
import { InfernoKernelService } from '../InfernoKernelService'
import { runtime } from '@deltachat-desktop/runtime-interface'

// Mock logger
jest.mock('@deltachat-desktop/shared/logger', () => ({
  getLogger: () => ({
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }),
}))

// Mock runtime settings access
jest.mock('@deltachat-desktop/runtime-interface', () => ({
  runtime: {
    getDesktopSettings: jest.fn(),
  },
}))

const mockGetDesktopSettings = runtime.getDesktopSettings as jest.Mock

describe('InfernoKernelService', () => {
  let service: InfernoKernelService
  let boot: jest.SpyInstance

  beforeEach(() => {
    jest.restoreAllMocks()
    boot = jest.spyOn(InfernoKernel.prototype, 'boot')
    // Reset singleton
    ;(InfernoKernelService as any).instance = null
    service = InfernoKernelService.getInstance()
  })

  it('should be a singleton', () => {
    expect(InfernoKernelService.getInstance()).toBe(service)
  })

  it('should not boot when the bot is disabled', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: false,
    })

    const running = await service.init()

    expect(running).toBe(false)
    expect(boot).not.toHaveBeenCalled()
    expect(service.isRunning()).toBe(false)
    expect(service.getStatus()).toEqual({
      enabled: false,
      state: 'stopped',
      kernelStats: null,
      atomCount: 0,
      attentionStats: null,
    })
  })

  it('should not boot when parallel processing is turned off', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
      deepTreeEchoBotUseParallelProcessing: false,
    })

    const running = await service.init()

    expect(running).toBe(false)
    expect(boot).not.toHaveBeenCalled()
    expect(service.getStatus().enabled).toBe(false)
  })

  it('should boot the kernel when enabled', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
    })

    const running = await service.init()

    expect(running).toBe(true)
    expect(boot).toHaveBeenCalledTimes(1)
    expect(service.isRunning()).toBe(true)

    const status = service.getStatus()
    expect(status.enabled).toBe(true)
    expect(status.state).toBe('running')
    expect(status.kernelStats?.activeProcesses).toBe(4)
    expect(status.attentionStats).toEqual(
      expect.objectContaining({ focusSize: 0 })
    )
  })

  it('should be idempotent when already running', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
    })

    await service.init()
    await service.init()

    expect(boot).toHaveBeenCalledTimes(1)
  })

  it('should report an error state when boot fails', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
    })
    boot.mockRejectedValueOnce(new Error('boot failure'))

    const running = await service.init()

    expect(running).toBe(false)
    expect(service.isRunning()).toBe(false)
    expect(service.getStatus().state).toBe('error')
  })

  it('should expose AtomSpace operations when running', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
    })
    await service.init()

    const atom = service.addConcept('cat')

    expect(atom).toMatchObject({ type: 'ConceptNode', name: 'cat' })
    expect(service.getAtomsByName('cat')).toEqual([atom])
    expect(service.getStatus()).toMatchObject({
      atomCount: 1,
      kernelStats: { totalAtoms: 1 },
    })
  })

  it('should return safe defaults when not running', () => {
    expect(service.addConcept('cat')).toBeNull()
    expect(service.addLink('InheritanceLink', ['a', 'b'])).toBeNull()
    expect(service.getAtomsByName('cat')).toEqual([])
    expect(service.runInference()).toEqual([])
    expect(service.getAttentionStats()).toBeNull()
  })

  it('should run PLN inference when running', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
    })
    await service.init()

    const [cat, mammal, animal] = ['cat', 'mammal', 'animal'].map(
      name => service.addConcept(name)!.id
    )
    service.addLink('InheritanceLink', [cat, mammal])
    service.addLink('InheritanceLink', [mammal, animal])

    const [inferred] = service.runInference(5)
    expect(inferred.outgoing).toEqual([cat, animal])
  })

  it('should shut down the kernel and reset state', async () => {
    mockGetDesktopSettings.mockResolvedValue({
      deepTreeEchoBotEnabled: true,
    })
    await service.init()

    await service.shutdown()

    expect(service.isRunning()).toBe(false)
    expect(service.getStatus()).toEqual(
      expect.objectContaining({
        state: 'stopped',
        kernelStats: null,
        atomCount: 0,
        attentionStats: null,
      })
    )
  })
})
