import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App, { hallWorkbench } from './App';
import './styles.css';
import './hall-workbench.css';

const root = document.getElementById('root');
if (!root) throw new Error('应用挂载节点不存在。');
if (hallWorkbench) document.documentElement.dataset.hallWorkbench = '';

createRoot(root).render(<StrictMode><App /></StrictMode>);
