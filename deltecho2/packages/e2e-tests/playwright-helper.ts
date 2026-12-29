import { BrowserContext, expect, Page } from '@playwright/test'

/**
 * What a new profile scans to get an account.
 *
 * - by default, a code of the mock service. It hands out accounts, but does not
 *   transport mail
 * - with E2E_LIVE_CHATMAIL=1, one of a public chatmail server. The pinned Delta
 *   Chat core (v1.159.x) requires the server's HTTPS `/new` endpoint in it
 * - with E2E_MAIL_SERVER set to the query of a DCLOGIN code, an account of its
 *   own on that server. tests/live-mail/run.sh app-suites does this
 */
export function accountUri(): string {
  const {
    E2E_LIVE_CHATMAIL,
    E2E_MAIL_SERVER,
    DC_CHATMAIL_DOMAIN = 'ci-chatmail.testrun.org',
    MOCK_CHATMAIL_PORT = '4650',
  } = process.env
  if (E2E_MAIL_SERVER) {
    return `dclogin:${crypto.randomUUID()}@localhost.test?${E2E_MAIL_SERVER}`
  }
  return E2E_LIVE_CHATMAIL === '1'
    ? `dcaccount:https://${DC_CHATMAIL_DOMAIN}/new`
    : `dcaccount:http://localhost:${MOCK_CHATMAIL_PORT}/new`
}

/**
 * The local mail server cannot be found from the address, so enter it in the
 * form for manual credentials. Does nothing for other servers.
 */
export async function fillInMailServer(page: Page): Promise<void> {
  if (!process.env.E2E_MAIL_SERVER) return
  const server = new URLSearchParams(process.env.E2E_MAIL_SERVER)
  const withoutEncryption = 'plain'
  await page.locator('#show-advanced-button').click()
  await page.locator('#imapServer').fill(server.get('ih') ?? '')
  await page.locator('#imapPort').fill(server.get('ip') ?? '')
  await page.locator('#imapSecurity').selectOption(withoutEncryption)
  await page.locator('#smtpServer').fill(server.get('sh') ?? '')
  await page.locator('#smtpPort').fill(server.get('sp') ?? '')
  await page.locator('#smtpSecurity').selectOption(withoutEncryption)
}

export const userNames = ['Alice', 'Bob', 'Chris', 'Denis', 'Eve']

export const groupName = 'TestGroup'

export type User = {
  name: string
  id: string
  address: string
  password?: string
}

// Use HTTP in CI/test environment, HTTPS otherwise
const BASE_URL =
  process.env.CI || process.env.NODE_ENV === 'test'
    ? 'http://localhost:3000/'
    : 'https://localhost:3000/'

export async function reloadPage(page: Page): Promise<void> {
  await page.goto(BASE_URL)
}

export async function clickThroughTestIds(
  page: Page,
  testIds: string[]
): Promise<void> {
  for await (const testId of testIds) {
    await page.getByTestId(testId).click()
  }
}

export async function switchToProfile(
  page: Page,
  accountId: string
): Promise<void> {
  await page.getByTestId(`account-item-${accountId}`).hover() // without click is not received!
  await page.getByTestId(`account-item-${accountId}`).click()
  await expect(page.getByTestId(`selected-account:${accountId}`)).toHaveCount(
    1,
    { timeout: 10000 }
  )
}

export async function createUser(
  userName: string,
  page: Page,
  existingProfiles: User[],
  isFirstOnboarding: boolean
): Promise<User> {
  const user = await createNewProfile(page, userName, isFirstOnboarding)

  expect(user.id).toBeDefined()

  existingProfiles.push(user)
  console.log(`User ${user.name} wurde angelegt!`, user)
  return user
}

export const getUser = (index: number, existingProfiles: User[]) => {
  if (!existingProfiles || existingProfiles.length < index + 1) {
    throw new Error(
      `Not enough profiles for test! Found ${existingProfiles?.length}`
    )
  }
  if (existingProfiles.length < 2) {
    throw new Error(
      `Not enough profiles for chat test! Found ${existingProfiles?.length}`
    )
  }
  return existingProfiles[index]
}

/**
 * create a profile after pasting DCACCOUNT link
 */
export async function createNewProfile(
  page: Page,
  name: string,
  isFirstOnboarding: boolean
): Promise<User> {
  const accountList = page.locator('.styles_module_account')

  // On a fresh launch startup creates an unconfigured account and opens the
  // onboarding dialog directly; there is no account item to wait for. Only
  // subsequent profiles need the sidebar Add Profile action.
  if (!isFirstOnboarding) {
    await expect(accountList.last()).toBeVisible()
    await page.getByTestId('add-account-button').click()
  }

  const createAccountButton = page.getByTestId('create-account-button')
  await expect(createAccountButton).toBeVisible()
  await createAccountButton.click()

  await page.evaluate(
    accountUri => navigator.clipboard.writeText(accountUri),
    accountUri()
  )
  await clickThroughTestIds(page, [
    'other-login-button',
    'scan-qr-login',
    'paste',
  ])

  // Wait for the dialog to close, so that the underlying content
  // becomes interactive, otherwise `fill()` might silently do nothing.
  await expect(page.getByTestId('qrscan-dialog')).not.toBeVisible()

  const nameInput = page.locator('#displayName')

  await expect(nameInput).toBeVisible()

  await nameInput.fill(name)

  await page.getByTestId('login-button').click()

  const newAccountList = page.locator('.styles_module_account')
  await expect(newAccountList.last()).toHaveClass(
    /(^|\s)styles_module_active(\s|$)/
  )
  // open settings to validate the name and to get
  // the (randomly) created mail address
  const settingsButton = page.getByTestId('open-settings-button')
  await settingsButton.click()

  await expect(page.locator('.styles_module_profileDisplayName')).toHaveText(
    name
  )
  await page.getByTestId('open-advanced-settings').click()
  await page.getByTestId('open-account-and-password').click()
  const addressLocator = page.locator('#addr')
  await expect(addressLocator).toHaveValue(/.+@.+/)
  const address = await addressLocator.inputValue()

  await page.getByTestId('cancel').click()
  await page.getByTestId('settings-advanced-close').click()

  const newId = await accountList
    .last()
    .getAttribute('x-account-sidebar-account-id')

  expect(newId).not.toBeNull()

  if (newId && address) {
    return {
      id: newId,
      name,
      address,
    }
  } else {
    throw new Error(`User ${name} could not be created!`)
  }
}

export async function getProfile(
  page: Page,
  accountId: string,
  includePasswd = false
): Promise<User> {
  await page.getByTestId(`account-item-${accountId}`).click({ button: 'right' })
  await page.getByTestId('open-settings-menu-item').click()
  const nameLocator = page.locator('.styles_module_profileDisplayName')
  await expect(nameLocator).not.toBeEmpty()
  const name = await nameLocator.textContent()
  await page.getByTestId('open-advanced-settings').click()
  await page.getByTestId('open-account-and-password').click()
  const addressLocator = page.locator('#addr')
  await expect(addressLocator).toHaveValue(/.+@.+/)
  const address = await addressLocator.inputValue()
  let password = ''
  if (includePasswd) {
    const passwdLocator = page.locator('#password')
    password = await passwdLocator.inputValue()
  }
  await page.getByTestId('cancel').click()
  await page.getByTestId('settings-advanced-close').click()

  return {
    id: accountId,
    name: name ?? '',
    address: address ?? '',
    password: password,
  }
}

export async function createProfiles(
  number: number,
  existingProfiles: User[],
  page: Page,
  context: BrowserContext,
  browserName: string
): Promise<void> {
  const hasProfileWithName = (name: string): boolean => {
    let hasProfile = false
    if (existingProfiles.length > 0) {
      existingProfiles.forEach(user => {
        if (user.name === name) {
          hasProfile = true
        }
      })
    }
    return hasProfile
  }
  if (browserName.toLowerCase().indexOf('chrom') > -1) {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  }
  for (let n = 0; n < number; n++) {
    if (!hasProfileWithName(userNames[n])) {
      await createUser(userNames[n], page, existingProfiles, n === 0)
    } else {
      console.log('User already exists')
    }
  }
}

export async function deleteAllProfiles(
  page: Page,
  existingProfiles: User[]
): Promise<void> {
  if (existingProfiles.length < 1) {
    throw new Error('Not existing profiles to delete!')
  }
  for (let i = 0; i < existingProfiles.length; i++) {
    const profileToDelete = existingProfiles[i]
    const deleted = await deleteProfile(page, profileToDelete.id)
    expect(deleted).toContain(profileToDelete.name)
    if (deleted) {
      /* ignore-console-log */
      console.log(`User ${profileToDelete.name} was deleted!`)
    }
  }
}

/**
 * can be used to load existing profiles from db
 * if fixtures are used, and the profiles are already created
 */
export async function loadExistingProfiles(page: Page): Promise<User[]> {
  // await page.goto('https://localhost:3000/')
  const existingProfiles: User[] = []
  await page.waitForSelector('.main-container')
  await expect(page.locator('.main-container')).toBeVisible()
  // the account button only appears once at least one account exists, so
  // on a fresh environment (no persisted profiles yet) there is nothing to
  // wait for and we can safely treat this as "no existing profiles"
  try {
    await page.waitForSelector('button.styles_module_account', {
      timeout: 5_000,
    })
  } catch {
    return []
  }
  await page.waitForSelector('button.styles_module_account[aria-busy=false]')
  const accountList = page.locator('button.styles_module_account')
  const existingAccountItems = await accountList.count()
  console.log('existingAccountItems', existingAccountItems)
  if (existingAccountItems > 0) {
    if (existingAccountItems === 1) {
      const welcomeDialog = await page
        .locator('.styles_module_welcome')
        .isVisible()
      if (welcomeDialog) {
        // special case: when no account exists on app start a new empty
        // account is created but not yet persisted, so there are no
        // existing profiles in database yet
        return []
      }
    }
    for (let i = 0; i < existingAccountItems; i++) {
      const account = accountList.nth(i)
      const id = await account.getAttribute('x-account-sidebar-account-id')
      /* ignore-console-log */
      console.log(`Found account ${id}`)
      if (id) {
        const p = await getProfile(page, id)
        existingProfiles.push(p)
      }
    }
    return existingProfiles
  }
  return []
}

export async function deleteProfile(
  page: Page,
  accountId?: string // if empty, the last account will be deleted
): Promise<string | null> {
  await page.waitForSelector('.styles_module_account')
  const accountList = page.locator('.styles_module_account')
  await expect(accountList.last()).toBeVisible()
  const accounts = await accountList.all()
  if (accounts.length > 0) {
    if (accountId) {
      await page
        .getByTestId(`account-item-${accountId}`)
        .click({ button: 'right' })
    } else {
      await accountList.last().click({ button: 'right' })
    }
    // await page.screenshot({ path: 'accountList.png' })
    await page.getByTestId('delete-account-menu-item').click()
    await expect(page.getByTestId('account-deletion-dialog')).toBeVisible()
    const userName: string | null = await page
      .locator('.styles_module_accountName > div')
      .nth(0)
      .textContent()
    const deleteButton = page.getByTestId('delete-account')
    await expect(deleteButton).toBeVisible()
    await deleteButton.click()
    await expect(page.locator('.styles_module_infoBox')).toBeVisible()
    if (accountId) {
      await expect(page.getByTestId(`account-item-${accountId}`)).toHaveCount(0)
    }
    return userName
  }
  return null
}
