надо кроме возможности создания шаблона по заранее написанному коду, 
иметь возможность создать шаблон на основе содержимого выбранной папки. 
предполагаем что название компонента на основе которого 
будет создан шаблон совпадает с названием выбранной папки.

> npm install -g vsce

```ps
npm warn deprecated inflight@1.0.6: This module is not supported, and leaks memory. Do not use it. Check out lru-cache if you want a good and tested way to coalesce async requests by a key value, which is much more comprehensive and powerful.
npm warn deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported
npm warn deprecated vsce@2.15.0: vsce has been renamed to @vscode/vsce. Install using @vscode/vsce instead.
```

> vsce package

Или создайте vsix без публикации проверок

> vsce package --no-dependencies --no-rewrite-relative-links


React Component Context Generator переименовать -> VS Component From Template
	Component From Template

>>+ убери использование parseJsonWithComments и сопутствующие функции  

>>+ если нет шаблонов то выдавать сообщение об ошибке и не спрашивать название компонента

>>+ если выбран файл а не папка то не предлагать создать шаблон из папки

>>?+ если в выбранной папке нет файлов или файлов больше 5 то не предлагать создать шаблон из папки

>> 

>> 

