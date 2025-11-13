import * as vscode from 'vscode'
import * as fs from 'fs'
import * as path from 'path'

const TEMPLATE_CFG_FILE = 'cft-templates.json'

type TemplateFile = { file: string; content: string | string[] }
type TemplatesConfig = { templates: Record<string, TemplateFile[]> }

function toPascalCase(input: string) {
  return input
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map(s => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase())
    .join('')
}

function toCamelCase(input: string) {
  const pascal = toPascalCase(input)
  return pascal.charAt(0).toLowerCase() + pascal.slice(1)
}

function toKebabCase(input: string) {
  return input
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/--+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
}

function replacePlaceholders(content: string, name: string) {
  const pascal = toPascalCase(name)
  const camel = toCamelCase(name)
  const kebab = toKebabCase(name)
  return content
    .replace(/\{\{ComponentName\}\}/g, pascal)
    .replace(/\{\{componentName\}\}/g, camel)
    .replace(/\{\{kebab\}\}/g, kebab)
}

function normalizeContent(c: string | string[], name: string): string {
  if (Array.isArray(c)) {
    return c.map(line => replacePlaceholders(line, name)).join('\n') + '\n'
  }
  return replacePlaceholders(c, name)
}

function getWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
  return vscode.workspace.workspaceFolders?.[0]
}

async function readTemplates(templateKey: string): Promise<TemplateFile[]> {
  const dir = getTemplatesDir()
  if (dir) {
    const dirTpl = readDirTemplateFiles(dir, templateKey)
    if (dirTpl && dirTpl.length) return dirTpl
  }
  const configPathSetting = vscode.workspace.getConfiguration().get<string>('cftExt.templatesPath')
  const workspace = getWorkspaceFolder()
  let candidates: string[] = []
  if (configPathSetting && workspace) {
    candidates.push(path.join(workspace.uri.fsPath, configPathSetting))
  }
  if (workspace) {
    candidates.push(path.join(workspace.uri.fsPath, '.vscode', TEMPLATE_CFG_FILE))
  }

  for (const p of candidates) {
    try {
      const raw = fs.readFileSync(p, 'utf8')
      const parsed = JSON.parse(raw) as TemplatesConfig
      const tpl = parsed.templates?.[templateKey]
      if (tpl && Array.isArray(tpl)) return tpl
    } catch {}
  }
  return []
}

function readAllTemplateKeys(): string[] {
  const keys = new Set<string>()
  const dir = getTemplatesDir()
  if (dir) {
    try {
      const list = fs.readdirSync(dir)
      for (const name of list) {
        const full = path.join(dir, name)
        if (fs.statSync(full).isDirectory()) keys.add(name)
      }
    } catch {}
  }
  const workspace = getWorkspaceFolder()
  const configPathSetting = vscode.workspace.getConfiguration().get<string>('cftExt.templatesPath')
  const candidates: string[] = []
  if (configPathSetting && workspace) candidates.push(path.join(workspace.uri.fsPath, configPathSetting))
  if (workspace) candidates.push(path.join(workspace.uri.fsPath, '.vscode', TEMPLATE_CFG_FILE))
  for (const p of candidates) {
    try {
      const raw = fs.readFileSync(p, 'utf8')
      const parsed = JSON.parse(raw) as TemplatesConfig
      Object.keys(parsed.templates || {}).forEach(k => keys.add(k))
    } catch {}
  }
  return Array.from(keys)
}


async function chooseName(): Promise<string | undefined> {
  const name = await vscode.window.showInputBox({
    title: 'Имя компонента',
    placeHolder: 'MyComponent',
    validateInput: v => (v.trim().length === 0 ? 'Введите имя компонента' : undefined)
  })
  return name?.trim()
}

function getTargetDirFromContext(resource: vscode.Uri | undefined): string | undefined {
  if (resource) return fs.statSync(resource.fsPath).isDirectory() ? resource.fsPath : path.dirname(resource.fsPath)
  const editor = vscode.window.activeTextEditor
  if (editor) return path.dirname(editor.document.uri.fsPath)
  const workspace = getWorkspaceFolder()
  if (workspace) return workspace.uri.fsPath
  return undefined
}

async function createComponentCommand(templateKey: string, resource?: vscode.Uri) {
  const name = await chooseName()
  if (!name) return
  const targetDir = getTargetDirFromContext(resource)
  if (!targetDir) {
    vscode.window.showErrorMessage('Не удалось определить директорию для создания компонента')
    return
  }
  const sub = vscode.workspace.getConfiguration().get<string>('cftExt.defaultSubdir') || ''
  const baseDir = sub ? path.join(targetDir, sub) : targetDir
  const componentDir = path.join(baseDir, toPascalCase(name))
  try {
    fs.mkdirSync(componentDir, { recursive: true })
    const files = await readTemplates(templateKey)
    if (!files || files.length === 0) {
      vscode.window.showErrorMessage(`Шаблон '${templateKey}' не найден`)
      return
    }
    for (const f of files) {
      const relative = replacePlaceholders(f.file, name)
      const content = normalizeContent(f.content, name)
      const full = path.join(componentDir, relative)
      const dir = path.dirname(full)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(full, content, 'utf8')
    }
    vscode.window.showInformationMessage(`Компонент ${toPascalCase(name)} создан`)
  } catch (e) {
    vscode.window.showErrorMessage(`Ошибка создания компонента: ${e}`)
  }
}

export function activate(context: vscode.ExtensionContext) {
  function updateHasTemplatesContext() {
    const keys = readAllTemplateKeys()
    vscode.commands.executeCommand('setContext', 'cftExt.hasTemplates', keys.length > 0)
  }
  updateHasTemplatesContext()

  const pickCmd = vscode.commands.registerCommand('cftExt.createFromTemplate', async (resource?: vscode.Uri) => {
    const keys = readAllTemplateKeys()
    if (keys.length === 0) {
      vscode.window.showErrorMessage('Шаблоны не найдены')
      updateHasTemplatesContext()
      return
    }
    updateHasTemplatesContext()
    const picked = await vscode.window.showQuickPick(keys, { title: 'Выберите шаблон' })
    if (!picked) return
    await createComponentCommand(picked, resource)
  })
  const addStubCmd = vscode.commands.registerCommand('cftExt.addTemplateStub', async () => {
    const workspace = getWorkspaceFolder()
    if (!workspace) {
      vscode.window.showErrorMessage('Нет открытого воркспейса')
      return
    }
    const configPathSetting = vscode.workspace.getConfiguration().get<string>('cftExt.templatesPath')
    const cfgPath = configPathSetting
      ? path.join(workspace.uri.fsPath, configPathSetting)
      : path.join(workspace.uri.fsPath, '.vscode', TEMPLATE_CFG_FILE)
    const name = await vscode.window.showInputBox({ title: 'Имя нового шаблона', placeHolder: 'tsx-new-template' })
    if (!name) return
    let config: TemplatesConfig = { templates: {} }
    try {
      const raw = fs.readFileSync(cfgPath, 'utf8')
      config = JSON.parse(raw)
    } catch {}
    if (!config.templates) config.templates = {}
    if (config.templates[name]) {
      vscode.window.showErrorMessage(`Шаблон '${name}' уже существует`)
      return
    }
    config.templates[name] = [
      { file: '{{ComponentName}}.tsx', content: [
            "import React from 'react' //???1",
            "",
            "type Props = { children?: React.ReactNode }",
            "",
            "export function {{ComponentName}}(props: Props) {",
            "",
            "  return <div>{props.children}</div>",
            "}"
      ] }
    ]
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true })
    const str = JSON.stringify(config, null, 2)
    fs.writeFileSync(cfgPath, str, 'utf8')
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(cfgPath))
    await vscode.window.showTextDocument(doc)
    vscode.window.showInformationMessage(`Добавлен шаблон '${name}' в ${TEMPLATE_CFG_FILE}`)
  })
  const createTemplateFromFolderCmd = vscode.commands.registerCommand('cftExt.createTemplateFromFolder', async (resource?: vscode.Uri) => {
    await createTemplateFromFolder(resource)
  })
  const dir = getTemplatesDir()
  if (dir) {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, '**'))
    watcher.onDidCreate(() => updateHasTemplatesContext())
    watcher.onDidChange(() => updateHasTemplatesContext())
    watcher.onDidDelete(() => updateHasTemplatesContext())
    context.subscriptions.push(watcher)
  }
  const workspace = getWorkspaceFolder()
  if (workspace) {
    const configPathSetting = vscode.workspace.getConfiguration().get<string>('cftExt.templatesPath')
    const cfgPath = configPathSetting
      ? path.join(workspace.uri.fsPath, configPathSetting)
      : path.join(workspace.uri.fsPath, '.vscode', TEMPLATE_CFG_FILE)
    if (pathExists(cfgPath)) {
      const watcherCfg = vscode.workspace.createFileSystemWatcher(cfgPath)
      watcherCfg.onDidCreate(() => updateHasTemplatesContext())
      watcherCfg.onDidChange(() => updateHasTemplatesContext())
      watcherCfg.onDidDelete(() => updateHasTemplatesContext())
      context.subscriptions.push(watcherCfg)
    }
  }
  context.subscriptions.push(pickCmd, addStubCmd, createTemplateFromFolderCmd)
}

export function deactivate() {}
function pathExists(p: string): boolean {
  try {
    fs.accessSync(p)
    return true
  } catch {
    return false
  }
}

function getTemplatesDir(): string | undefined {
  const workspace = getWorkspaceFolder()
  if (!workspace) return undefined
  const dirSetting = vscode.workspace.getConfiguration().get<string>('cftExt.templatesDir') || ''
  const full = dirSetting ? path.join(workspace.uri.fsPath, dirSetting) : undefined
  return full && pathExists(full) ? full : undefined
}

function readDirTemplateFiles(baseDir: string, key: string): TemplateFile[] | undefined {
  const tplDir = path.join(baseDir, key)
  if (!pathExists(tplDir) || !fs.statSync(tplDir).isDirectory()) return undefined
  const out: TemplateFile[] = []
  function walk(current: string, rel: string) {
    const entries = fs.readdirSync(current)
    for (const e of entries) {
      const full = path.join(current, e)
      const r = path.join(rel, e)
      const st = fs.statSync(full)
      if (st.isDirectory()) walk(full, r)
      else {
        const content = fs.readFileSync(full, 'utf8')
        out.push({ file: r.replace(/\\/g, '/'), content })
      }
    }
  }
  walk(tplDir, '')
  return out
}
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function replaceNameVariants(input: string, baseName: string): string {
  const pas = toPascalCase(baseName)
  const cam = toCamelCase(baseName)
  const keb = toKebabCase(baseName)
  return input
    .replace(new RegExp(escapeRegExp(pas), 'g'), '{{ComponentName}}')
    .replace(new RegExp(escapeRegExp(cam), 'g'), '{{componentName}}')
    .replace(new RegExp(escapeRegExp(keb), 'g'), '{{kebab}}')
}

async function createTemplateFromFolder(resource?: vscode.Uri) {
  const workspace = getWorkspaceFolder()
  if (!workspace) {
    vscode.window.showErrorMessage('Нет открытого воркспейса')
    return
  }
  let source: vscode.Uri | undefined = resource
  if (!source) {
    const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, title: 'Выберите папку компонента' })
    source = pick?.[0]
  }
  if (!source) return
  const srcPath = source.fsPath
  if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isDirectory()) {
    vscode.window.showErrorMessage('Выбрана не папка')
    return
  }
  const countLimited = (root: string, limit: number): number => {
    let count = 0
    const walk = (dir: string) => {
      const entries = fs.readdirSync(dir)
      for (const e of entries) {
        const full = path.join(dir, e)
        const st = fs.statSync(full)
        if (st.isDirectory()) walk(full)
        else {
          count++
          if (count > limit) return
        }
      }
    }
    walk(root)
    return count
  }
  const filesCount = countLimited(srcPath, 5)
  if (filesCount === 0 || filesCount > 5) {
    vscode.window.showErrorMessage('В выбранной папке должно быть от 1 до 5 файлов')
    return
  }
  const baseName = path.basename(srcPath)
  const key = await vscode.window.showInputBox({ title: 'Имя шаблона', value: baseName, placeHolder: 'Имя шаблона' })
  if (!key) return
  const dir = getTemplatesDir()
  if (dir) {
    const dest = path.join(dir, key)
    if (fs.existsSync(dest)) {
      vscode.window.showErrorMessage(`Шаблон '${key}' уже существует в директории шаблонов`)
      return
    }
    fs.mkdirSync(dest, { recursive: true })
    const walk = (current: string) => {
      const entries = fs.readdirSync(current)
      for (const e of entries) {
        const full = path.join(current, e)
        const rel = path.relative(srcPath, full).replace(/\\/g, '/')
        const outRel = replaceNameVariants(rel, baseName)
        const outFull = path.join(dest, outRel)
        const st = fs.statSync(full)
        if (st.isDirectory()) {
          fs.mkdirSync(outFull, { recursive: true })
          walk(full)
        } else {
          const content = fs.readFileSync(full, 'utf8')
          const outContent = replaceNameVariants(content, baseName)
          fs.mkdirSync(path.dirname(outFull), { recursive: true })
          fs.writeFileSync(outFull, outContent, 'utf8')
        }
      }
    }
    walk(srcPath)
    vscode.window.showInformationMessage(`Шаблон '${key}' создан в директории шаблонов`)
    return
  }
  const configPathSetting = vscode.workspace.getConfiguration().get<string>('cftExt.templatesPath')
  const cfgPath = configPathSetting
    ? path.join(workspace.uri.fsPath, configPathSetting)
    : path.join(workspace.uri.fsPath, '.vscode', TEMPLATE_CFG_FILE)
  let config: TemplatesConfig = { templates: {} }
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8')
    config = JSON.parse(raw)
  } catch {}
  if (!config.templates) config.templates = {}
  if (config.templates[key]) {
    vscode.window.showErrorMessage(`Шаблон '${key}' уже существует в JSON-конфиге`)
    return
  }
  const files: TemplateFile[] = []
  const collect = (current: string) => {
    const entries = fs.readdirSync(current)
    for (const e of entries) {
      const full = path.join(current, e)
      const rel = path.relative(srcPath, full).replace(/\\/g, '/')
      const outRel = replaceNameVariants(rel, baseName)
      const st = fs.statSync(full)
      if (st.isDirectory()) {
        collect(full)
      } else {
        const content = fs.readFileSync(full, 'utf8')
        const outContent = replaceNameVariants(content, baseName)
        const lines = outContent.replace(/\r\n/g, '\n').split('\n')
        files.push({ file: outRel, content: lines })
      }
    }
  }
  collect(srcPath)
  config.templates[key] = files
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true })
  const str = JSON.stringify(config, null, 2)
  fs.writeFileSync(cfgPath, str, 'utf8')
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(cfgPath))
  await vscode.window.showTextDocument(doc)
  vscode.window.showInformationMessage(`Шаблон '${key}' добавлен в JSON-конфиг`)
}

