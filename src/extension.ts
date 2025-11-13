import * as vscode from 'vscode'
import * as fs from 'fs'
import * as path from 'path'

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
  const configPathSetting = vscode.workspace.getConfiguration().get<string>('reactComponent.templatesPath')
  const workspace = getWorkspaceFolder()
  let candidates: string[] = []
  if (configPathSetting && workspace) {
    candidates.push(path.join(workspace.uri.fsPath, configPathSetting))
  }
  if (workspace) {
    candidates.push(path.join(workspace.uri.fsPath, '.vscode', 'react-component-templates.json'))
  }

  for (const p of candidates) {
    try {
      const raw = fs.readFileSync(p, 'utf8')
      const parsed = JSON.parse(raw) as TemplatesConfig
      const tpl = parsed.templates?.[templateKey]
      if (tpl && Array.isArray(tpl)) return tpl
    } catch {}
  }

  const builtIn: TemplatesConfig = {
    templates: {
      default: [
        {
          file: 'index.ts',
          content: "export { default as {{ComponentName}} } from './{{ComponentName}}'\n"
        },
        {
          file: '{{ComponentName}}.tsx',
          content:
            "import React from 'react'\n\n" +
            "type Props = { children?: React.ReactNode }\n\n" +
            "export default function {{ComponentName}}(props: Props) {\n" +
            "  return <div>{props.children}</div>\n" +
            "}\n"
        },
        {
          file: '{{ComponentName}}.module.css',
          content: '.root {}\n'
        }
      ],
      styled: [
        {
          file: 'index.ts',
          content: "export { default as {{ComponentName}} } from './{{ComponentName}}'\n"
        },
        {
          file: '{{ComponentName}}.tsx',
          content:
            "import React from 'react'\n" +
            "import styled from 'styled-components'\n\n" +
            "const Root = styled.div``\n\n" +
            "type Props = { children?: React.ReactNode }\n\n" +
            "export default function {{ComponentName}}(props: Props) {\n" +
            "  return <Root>{props.children}</Root>\n" +
            "}\n"
        }
      ],
      withTest: [
        {
          file: 'index.ts',
          content: "export { default as {{ComponentName}} } from './{{ComponentName}}'\n"
        },
        {
          file: '{{ComponentName}}.tsx',
          content:
            "import React from 'react'\n\n" +
            "export default function {{ComponentName}}() {\n" +
            "  return <div>{{ComponentName}}</div>\n" +
            "}\n"
        },
        {
          file: '{{ComponentName}}.test.tsx',
          content:
            "import { render } from '@testing-library/react'\n" +
            "import {{ComponentName}} from './{{ComponentName}}'\n\n" +
            "test('renders', () => {\n" +
            "  render(<{{ComponentName}} />)\n" +
            "})\n"
        }
      ]
    }
  }
  return builtIn.templates[templateKey]
}

function readAllTemplateKeys(): string[] {
  const keys = new Set<string>()
  const workspace = getWorkspaceFolder()
  const configPathSetting = vscode.workspace.getConfiguration().get<string>('reactComponent.templatesPath')
  const candidates: string[] = []
  if (configPathSetting && workspace) candidates.push(path.join(workspace.uri.fsPath, configPathSetting))
  if (workspace) candidates.push(path.join(workspace.uri.fsPath, '.vscode', 'react-component-templates.json'))
  for (const p of candidates) {
    try {
      const raw = fs.readFileSync(p, 'utf8')
      const parsed = JSON.parse(raw) as TemplatesConfig
      Object.keys(parsed.templates || {}).forEach(k => keys.add(k))
    } catch {}
  }
  ;['default', 'styled', 'withTest'].forEach(k => keys.add(k))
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
  const sub = vscode.workspace.getConfiguration().get<string>('reactComponent.defaultSubdir') || ''
  const baseDir = sub ? path.join(targetDir, sub) : targetDir
  const componentDir = path.join(baseDir, toPascalCase(name))
  try {
    fs.mkdirSync(componentDir, { recursive: true })
    const files = await readTemplates(templateKey)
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
  const defaultCmd = vscode.commands.registerCommand('reactComponent.createDefault', (resource?: vscode.Uri) => createComponentCommand('default', resource))
  const styledCmd = vscode.commands.registerCommand('reactComponent.createStyled', (resource?: vscode.Uri) => createComponentCommand('styled', resource))
  const withTestCmd = vscode.commands.registerCommand('reactComponent.createWithTest', (resource?: vscode.Uri) => createComponentCommand('withTest', resource))
  const pickCmd = vscode.commands.registerCommand('reactComponent.createFromTemplate', async (resource?: vscode.Uri) => {
    const keys = readAllTemplateKeys()
    const picked = await vscode.window.showQuickPick(keys, { title: 'Выберите шаблон' })
    if (!picked) return
    await createComponentCommand(picked, resource)
  })
  const addStubCmd = vscode.commands.registerCommand('reactComponent.addTemplateStub', async () => {
    const workspace = getWorkspaceFolder()
    if (!workspace) {
      vscode.window.showErrorMessage('Нет открытого воркспейса')
      return
    }
    const configPathSetting = vscode.workspace.getConfiguration().get<string>('reactComponent.templatesPath')
    const cfgPath = configPathSetting
      ? path.join(workspace.uri.fsPath, configPathSetting)
      : path.join(workspace.uri.fsPath, '.vscode', 'react-component-templates.json')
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
      { file: 'index.ts', content: ["export { default as {{ComponentName}} } from './{{ComponentName}}'"] },
      { file: '{{ComponentName}}.tsx', content: [
        "import React from 'react'",
        "",
        "export default function {{ComponentName}}(){ return <div>{{ComponentName}}</div> }"
      ] }
    ]
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true })
    fs.writeFileSync(cfgPath, JSON.stringify(config, null, 2), 'utf8')
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(cfgPath))
    await vscode.window.showTextDocument(doc)
    vscode.window.showInformationMessage(`Добавлен шаблон '${name}' в react-component-templates.json`)
  })
  context.subscriptions.push(defaultCmd, styledCmd, withTestCmd, pickCmd, addStubCmd)
}

export function deactivate() {}

