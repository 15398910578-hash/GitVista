import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import type { GitFile } from '../../shared/types';
import './changes-tree.css';

type Node = { kind: 'dir'; name: string; path: string; total: number; children: Node[] } | { kind: 'file'; name: string; file: GitFile };
type Dir = Extract<Node, { kind: 'dir' }>;
const findDir = (children: Node[], name: string): Dir | undefined => children.find((node): node is Dir => node.kind === 'dir' && node.name === name);

/** 按路径把文件聚成分层目录：文件夹在前、按名称排序，文件夹带内部文件总数。 */
function build(files: GitFile[]): Node[] {
  const root: Dir = { kind: 'dir', name: '', path: '', total: files.length, children: [] };
  for (const file of files) {
    const segments = file.path.split('/');
    let current = root;
    for (let index = 0; index < segments.length - 1; index++) {
      const name = segments[index];
      let child = findDir(current.children, name);
      if (!child) { child = { kind: 'dir', name, path: current.path ? `${current.path}/${name}` : name, total: 0, children: [] }; current.children.push(child); }
      child.total++;
      current = child;
    }
    current.children.push({ kind: 'file', name: segments[segments.length - 1], file });
  }
  const sort = (dir: Dir) => {
    dir.children.sort((left, right) => left.kind === right.kind ? left.name.localeCompare(right.name, 'zh-Hans-CN', { numeric: true }) : left.kind === 'dir' ? -1 : 1);
    for (const child of dir.children) if (child.kind === 'dir') sort(child);
  };
  sort(root);
  return root.children;
}

/**
 * 本地变更的文件夹视图：一个文件有改动，它所在的所有上级文件夹都会显示出来并带数量标记，
 * 可以逐级折叠；文件行沿用现有列表的行渲染（勾选、状态、冲突入口都保持不变）。
 */
export default function ChangesTree({ files, renderFile, staged, groupKey }: { files: GitFile[]; renderFile: (file: GitFile, staged: boolean) => React.ReactNode; staged: boolean; groupKey: string }) {
  const tree = useMemo(() => build(files), [files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('gitvista.changesTreeCollapsed') || '[]') as string[]); } catch { return new Set<string>(); }
  });
  const toggle = (key: string) => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    try { localStorage.setItem('gitvista.changesTreeCollapsed', JSON.stringify([...next])); } catch { /* 忽略存储失败 */ }
    return next;
  });

  const renderNode = (node: Node, depth: number): React.ReactNode => {
    if (node.kind === 'file') return <div className="changes-tree-file" style={{ paddingLeft: depth * 14 + 4 }}>{renderFile(node.file, staged)}</div>;
    const key = `${groupKey}\0${node.path}`;
    const open = !collapsed.has(key);
    return <Fragment key={key}>
      <button type="button" className="change-folder" style={{ paddingLeft: depth * 14 + 8 }} aria-expanded={open} title={node.path} onClick={() => toggle(key)}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <Folder size={13} />
        <span className="change-folder-name">{node.name}</span>
        <i className="change-folder-count">{node.total}</i>
      </button>
      {open && node.children.map(child => renderNode(child, depth + 1))}
    </Fragment>;
  };

  return <div className="changes-tree">{tree.map(node => <Fragment key={node.kind === 'file' ? node.file.path : node.path}>{renderNode(node, 0)}</Fragment>)}</div>;
}
