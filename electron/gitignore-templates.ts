/**
 * 内置的 .gitignore 模板：通用规则 + 按语言的常用规则。
 * 只收录各生态里公认的生成物，拿不准的不写，避免误伤用户想提交的目录（例如 Go 的 vendor）。
 */
import type { IgnoreTemplate } from '../shared/types';

const COMMON = `# 操作系统
.DS_Store
Thumbs.db
desktop.ini
ehthumbs.db

# 编辑器与 IDE
.idea/
.vscode/
*.sublime-workspace
*.sublime-project
*.swp
*.swo
*~

# 日志与临时文件
*.log
*.tmp
*.temp
*.bak
`;

const TEMPLATES: Record<string, { name: string; description: string; body: string }> = {
  node: {
    name: 'Node.js',
    description: 'node_modules、构建产物、npm / yarn / pnpm 调试日志',
    body: `# 依赖
node_modules/
jspm_packages/
bower_components/
.pnpm-store/

# 构建产物
build/
dist/
out/
.next/
.nuxt/
.svelte-kit/
.turbo/
.cache/
.parcel-cache/
*.tsbuildinfo

# 包管理器日志
npm-debug.log*
yarn-debug.log*
yarn-error.log*
pnpm-debug.log*
lerna-debug.log*

# 环境变量（含密钥，按需调整）
.env
.env.local
.env.*.local

# 测试与覆盖率
coverage/
.nyc_output/

# Electron 打包产物
release/
`,
  },
  python: {
    name: 'Python',
    description: '__pycache__、虚拟环境、打包产物、pytest / mypy 缓存',
    body: `# 字节码与缓存
__pycache__/
*.py[cod]
*$py.class
.pytest_cache/
.mypy_cache/
.ruff_cache/
.tox/
.nox/

# 虚拟环境
.venv/
venv/
env/
ENV/

# 打包与构建
build/
develop-eggs/
downloads/
eggs/
.eggs/
*.egg-info/
*.egg
wheels/
sdist/

# 测试与类型检查
.coverage
.coverage.*
htmlcov/
coverage.xml
.hypothesis/

# 环境变量（含密钥，按需调整）
.env

# Jupyter
.ipynb_checkpoints/

# 本地数据库
*.sqlite3
*.db
`,
  },
  go: {
    name: 'Go',
    description: '编译出的二进制、测试与性能分析产物（不含 vendor）',
    body: `# 编译产物
/bin/
/dist/
/out/
*.exe
*.exe~
*.dll
*.so
*.dylib
*.test
*.prof
*.out

# Go 工作区（按需调整）
go.work
go.work.sum

# 环境变量（含密钥，按需调整）
.env
`,
  },
  java: {
    name: 'Java / Kotlin',
    description: 'Maven target、Gradle 构建目录、IDE 工程文件',
    body: `# Maven
target/
pom.xml.tag
pom.xml.releaseBackup
pom.xml.versionsBackup
release.properties

# Gradle
.gradle/
build/
!gradle/wrapper/gradle-wrapper.jar
gradle-app.setting
!**/src/main/**/build/
!**/src/test/**/build/

# IDE
.idea/
*.iml
*.ipr
*.iws
.classpath
.project
.settings/
.factorypath
.springBeans

# 日志
*.log
`,
  },
  cpp: {
    name: 'C / C++',
    description: 'CMake 构建目录、目标文件与可执行文件、Visual Studio 缓存',
    body: `# 构建目录
build/
cmake-build-*/
out/
x64/
x86/
Debug/
Release/
RelWithDebInfo/
MinSizeRel/

# 编译产物
*.o
*.obj
*.a
*.lib
*.so
*.so.*
*.dylib
*.dll
*.exe
*.pdb
*.ilk
*.exp
*.idb

# CMake
CMakeCache.txt
CMakeFiles/
cmake_install.cmake
install_manifest.txt
compile_commands.json

# Visual Studio
.vs/
*.user
*.suo
*.sln.docstates

# 依赖与 Conan / vcpkg
deps/
.conan/
vcpkg_installed/
`,
  },
  rust: {
    name: 'Rust',
    description: 'Cargo 构建目录与备份文件',
    body: `# 构建产物
target/
**/*.rs.bk

# 环境变量（含密钥，按需调整）
.env
`,
  },
  dotnet: {
    name: 'C# / .NET',
    description: 'bin / obj 构建目录、VS 与 Rider 配置、测试结果',
    body: `# 构建产物
bin/
obj/
out/
[Bb]in/
[Oo]bj/
[Ll]og/
[Ll]ogs/

# Visual Studio / Rider
.vs/
.idea/
*.user
*.suo
*.userosscache
*.sln.docstates

# 测试结果
[Tt]est[Rr]esult*/
coverage/
TestResults/

# NuGet
*.nupkg
packages/
!**/packages/build/
project.lock.json
project.fragment.lock.json
artifacts/

# 环境变量（含密钥，按需调整）
.env
`,
  },
};

export const IGNORE_TEMPLATES: IgnoreTemplate[] = Object.entries(TEMPLATES).map(([id, template]) => ({ id, name: template.name, description: template.description }));

export function isIgnoreTemplate(value: unknown): value is string { return typeof value === 'string' && Object.hasOwn(TEMPLATES, value); }

/** 模板内容 = 通用规则 + 语言规则。 */
export function templateContent(id: string): string {
  if (!isIgnoreTemplate(id)) throw new Error('不支持的 .gitignore 模板。');
  return `# ===== 通用 =====\n${COMMON}\n# ===== ${TEMPLATES[id].name} =====\n${TEMPLATES[id].body}`;
}
