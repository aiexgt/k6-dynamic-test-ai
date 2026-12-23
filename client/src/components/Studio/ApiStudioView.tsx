import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Play,
  Square,
  Plus,
  Save,
  Trash2,
  FolderPlus,
  Folder,
  FolderOpen,
  Search,
  Copy,
  Check,
  Clock,
  Variable,
  BookOpen,
  Terminal,
  RefreshCw,
  Columns2,
  Rows2,
  Sparkles,
  CheckCircle2,
  XCircle,
  Edit2,
  Globe,
  RotateCcw,
  Eye,
  Upload,
  Download,
  KeyRound,
  ChevronRight
} from 'lucide-react';
import {
  ApiType,
  Environment,
  ExecutionContext,
  HttpMethod,
  StudioCollection,
  StudioExecuteResult,
  StudioHeaderItem,
  StudioRequest,
  Variant
} from '../../types';
import { api } from '../../api';
import { CodeEditor } from '../common/CodeEditor';
import { GraphQLSchemaService } from '../../services/graphqlSchemaService';
import { useFeedback } from '../../context/FeedbackContext';
import { parseUrlToPathAndParams, buildUrlFromPathAndParams } from '../../utils/urlParams';
import {
  parsePostmanCollectionToStudio,
  exportStudioCollectionToPostman,
  parsePostmanEnvironment,
  exportEnvironmentToPostman,
  parseCurlCommand
} from '../../utils/postmanTransfer';

interface ApiStudioViewProps {
  environments: Environment[];
  activeEnvironmentId?: string;
  variants: Variant[];
  executionContext?: ExecutionContext;
  onEnvironmentUpdated?: (updatedEnv: Environment) => void;
  onEnvironmentCreated?: (newEnv: Environment) => void;
}

type StudioAuthType = 'inherit' | 'bearer' | 'basic' | 'apikey';

interface StudioTab {
  tabId: string;
  savedRequestId?: string;
  collectionId: string;
  name: string;
  apiType: ApiType;
  method: HttpMethod;
  url: string;
  query: string;
  variablesJson: string;
  body: string;
  headers: StudioHeaderItem[];
  disabledEnvHeaders: string[];
  authType?: StudioAuthType;
  authToken?: string;
  authUsername?: string;
  authPassword?: string;
  authApiKeyName?: string;
  authApiKeyValue?: string;
  isDirty: boolean;
  isLoading: boolean;
  result?: StudioExecuteResult | null;
}

interface StudioHistoryEntry {
  id: string;
  timestamp: string;
  name: string;
  apiType: ApiType;
  method: HttpMethod;
  url: string;
  query: string;
  variablesJson: string;
  body: string;
  headers: StudioHeaderItem[];
  disabledEnvHeaders: string[];
  status: number;
  durationMs: number;
}

type SidebarSection = 'collections' | 'variants' | 'history';
type RequestPanelTab = 'primary' | 'secondary' | 'auth' | 'headers' | 'envVars' | 'curl';
type ResponsePanelTab = 'body' | 'headers' | 'sent' | 'tests';
type ResponseViewMode = 'pretty' | 'raw' | 'preview';

const METHOD_COLOR_CLASSES: Record<HttpMethod, string> = {
  GET: 'text-emerald-600 dark:text-emerald-400',
  POST: 'text-amber-600 dark:text-amber-400',
  PUT: 'text-blue-600 dark:text-blue-400',
  PATCH: 'text-violet-600 dark:text-violet-400',
  DELETE: 'text-rose-600 dark:text-rose-400'
};

const HISTORY_STORAGE_KEY = 'api_studio_history_v1';

function createEmptyTab(collectionId: string = 'col-general', overrides?: Partial<StudioTab>): StudioTab {
  return {
    tabId: `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    collectionId,
    name: 'Nueva Petición',
    apiType: 'GRAPHQL',
    method: 'POST',
    url: '',
    query: 'query {\n  storeConfig {\n    store_code\n    store_name\n  }\n}',
    variablesJson: '{}',
    body: '{\n  \n}',
    headers: [],
    disabledEnvHeaders: [],
    isDirty: false,
    isLoading: false,
    result: null,
    ...overrides
  };
}

function interpolatePreview(template: string, vars: Record<string, string>): string {
  if (!template) return '';
  return template.replace(/\{\{([^{}]+)\}\}/g, (match, key) => {
    const trimmed = key.trim();
    if (vars[trimmed] !== undefined) return vars[trimmed];
    const lower = trimmed.toLowerCase();
    for (const [k, v] of Object.entries(vars)) {
      if (k.toLowerCase() === lower) return v;
    }
    return match;
  });
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export const ApiStudioView: React.FC<ApiStudioViewProps> = ({
  environments,
  activeEnvironmentId,
  variants,
  executionContext,
  onEnvironmentUpdated,
  onEnvironmentCreated
}) => {
  const { toast } = useFeedback();

  // Environment & Editable Variables state
  const [selectedEnvId, setSelectedEnvId] = useState<string>(activeEnvironmentId || environments[0]?.id || '');
  const [editableEnvVars, setEditableEnvVars] = useState<Array<{ id: string; key: string; value: string }>>([]);
  const [editableGraphqlUrl, setEditableGraphqlUrl] = useState<string>('');
  const [editableRestUrl, setEditableRestUrl] = useState<string>('');
  const [editableStoreCode, setEditableStoreCode] = useState<string>('');
  const [envModified, setEnvModified] = useState<boolean>(false);
  const [isSavingEnv, setIsSavingEnv] = useState<boolean>(false);

  // Collections & Requests (Administrable)
  const [collections, setCollections] = useState<StudioCollection[]>([]);
  const [savedRequests, setSavedRequests] = useState<StudioRequest[]>([]);
  const [expandedCols, setExpandedCols] = useState<Record<string, boolean>>({ 'col-general': true });
  const [sidebarSection, setSidebarSection] = useState<SidebarSection>('collections');
  const [sidebarSearch, setSidebarSearch] = useState<string>('');

  // Collection / Save Modals (inline)
  const [newCollectionName, setNewCollectionName] = useState<string>('');
  const [isCreatingCollection, setIsCreatingCollection] = useState<boolean>(false);
  const [renamingColId, setRenamingColId] = useState<string | null>(null);
  const [renamingColName, setRenamingColName] = useState<string>('');
  const [saveAsModalOpen, setSaveAsModalOpen] = useState<boolean>(false);
  const [saveAsName, setSaveAsName] = useState<string>('');
  const [saveAsColId, setSaveAsColId] = useState<string>('col-general');

  // Tabs & Workspace
  const [tabs, setTabs] = useState<StudioTab[]>(() => [createEmptyTab('col-general')]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].tabId);
  const [reqPanelTab, setReqPanelTab] = useState<RequestPanelTab>('primary');
  const [resPanelTab, setResPanelTab] = useState<ResponsePanelTab>('body');
  const [splitLayout, setSplitLayout] = useState<'vertical' | 'horizontal'>('vertical');

  // GraphiQL Schema Explorer
  const [showSchemaDocs, setShowSchemaDocs] = useState<boolean>(false);
  const [schemaSearch, setSchemaSearch] = useState<string>('');
  const [schemaOps, setSchemaOps] = useState<{
    queries: Array<{ name: string; description?: string; args: string }>;
    mutations: Array<{ name: string; description?: string; args: string }>;
  }>({ queries: [], mutations: [] });
  const [isLoadingSchema, setIsLoadingSchema] = useState<boolean>(false);

  // History
  const [history, setHistory] = useState<StudioHistoryEntry[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  // Response search / copy & Postman-like UI states
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [responseSearch, setResponseSearch] = useState<string>('');
  const [responseViewMode, setResponseViewMode] = useState<ResponseViewMode>('pretty');
  const [showQuickLook, setShowQuickLook] = useState<boolean>(false);
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importTab, setImportTab] = useState<'collection' | 'curl' | 'environment'>('collection');
  const [importText, setImportText] = useState<string>('');
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const activeEnv = useMemo(
    () => environments.find(e => e.id === selectedEnvId) || environments[0] || null,
    [environments, selectedEnvId]
  );

  const activeTab = useMemo(
    () => tabs.find(t => t.tabId === activeTabId) || tabs[0],
    [tabs, activeTabId]
  );

  // Sync selectedEnvId when activeEnvironmentId or environments change
  useEffect(() => {
    if (activeEnvironmentId) {
      setSelectedEnvId(activeEnvironmentId);
    } else if (!selectedEnvId && environments.length > 0) {
      setSelectedEnvId(environments[0].id);
    }
  }, [activeEnvironmentId, environments]);

  // Load collections & saved requests on mount
  const loadStudioData = useCallback(async () => {
    try {
      const [cols, reqs] = await Promise.all([
        api.getStudioCollections(),
        api.getStudioRequests()
      ]);
      setCollections(cols);
      setSavedRequests(reqs);
      const nextExpanded: Record<string, boolean> = {};
      cols.forEach(c => {
        nextExpanded[c.id] = true;
      });
      setExpandedCols(prev => ({ ...nextExpanded, ...prev }));
    } catch (err) {
      console.error('Error loading studio data:', err);
    }
  }, []);

  useEffect(() => {
    loadStudioData();
  }, [loadStudioData]);

  // Populate editable environment variables whenever activeEnv changes
  const resetEditableEnvFromSource = useCallback((env: Environment | null) => {
    if (!env) return;
    setEditableGraphqlUrl(env.magentoUrl || '');
    setEditableRestUrl(env.magentoRestUrl || '');
    setEditableStoreCode(env.storeCode || '');
    const entries = Object.entries(env.variables || {}).map(([k, v], idx) => ({
      id: `envvar-${idx}-${k}`,
      key: k,
      value: String(v ?? '')
    }));
    setEditableEnvVars(entries);
    setEnvModified(false);
  }, []);

  useEffect(() => {
    if (activeEnv) {
      resetEditableEnvFromSource(activeEnv);
    }
  }, [activeEnv?.id, resetEditableEnvFromSource]);

  // Build flat variable map from editableEnvVars + URLs
  const currentVarMap = useMemo(() => {
    const map: Record<string, string> = {
      magentoUrl: editableGraphqlUrl,
      magentoRestUrl: editableRestUrl || editableGraphqlUrl,
      storeCode: editableStoreCode
    };
    editableEnvVars.forEach(item => {
      if (item.key.trim()) {
        map[item.key.trim()] = item.value;
      }
    });
    return map;
  }, [editableEnvVars, editableGraphqlUrl, editableRestUrl, editableStoreCode]);

  // Load GraphQL Schema operations for GraphiQL Docs Explorer
  const refreshSchemaExplorer = useCallback(async (force = false) => {
    if (!selectedEnvId) return;
    setIsLoadingSchema(true);
    try {
      await GraphQLSchemaService.syncSchema(selectedEnvId, force);
      const schema = GraphQLSchemaService.getSchema();
      if (schema) {
        const queryFields = schema.getQueryType()?.getFields() || {};
        const mutationFields = schema.getMutationType()?.getFields() || {};
        setSchemaOps({
          queries: Object.values(queryFields).map(f => ({
            name: f.name,
            description: f.description || undefined,
            args: f.args.map(a => `${a.name}: ${a.type.toString()}`).join(', ')
          })),
          mutations: Object.values(mutationFields).map(f => ({
            name: f.name,
            description: f.description || undefined,
            args: f.args.map(a => `${a.name}: ${a.type.toString()}`).join(', ')
          }))
        });
      }
    } catch (err) {
      console.error('Error loading schema explorer:', err);
    } finally {
      setIsLoadingSchema(false);
    }
  }, [selectedEnvId]);

  useEffect(() => {
    if (showSchemaDocs) {
      refreshSchemaExplorer(false);
    }
  }, [showSchemaDocs, refreshSchemaExplorer]);

  // Update active tab helper
  const updateActiveTab = useCallback((patch: Partial<StudioTab>) => {
    setTabs(prev =>
      prev.map(t => (t.tabId === activeTabId ? { ...t, ...patch } : t))
    );
  }, [activeTabId]);

  // Inherited environment headers for active tab
  const inheritedEnvHeaders = useMemo(() => {
    if (!activeEnv) return [];
    const base = activeEnv.customHeaders || {};
    const specific = activeTab?.apiType === 'GRAPHQL'
      ? activeEnv.graphqlHeaders || {}
      : activeEnv.restHeaders || {};
    const combined = { ...base, ...specific };
    return Object.entries(combined).map(([k, v]) => ({
      key: k,
      value: String(v ?? ''),
      resolvedValue: interpolatePreview(String(v ?? ''), currentVarMap)
    }));
  }, [activeEnv, activeTab?.apiType, currentVarMap]);

  // Sync Playground ExecutionContext variables into editableEnvVars
  const handleSyncContextVars = () => {
    if (!executionContext) return;
    const updates: Record<string, string> = {};
    if (executionContext.cartId) updates.cartId = executionContext.cartId;
    if (executionContext.token) {
      updates.token = executionContext.token;
      updates.customerToken = executionContext.token;
    }
    if (executionContext.orderNumber) updates.orderNumber = executionContext.orderNumber;
    Object.entries(executionContext.variables || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null) {
        updates[k] = typeof v === 'object' ? JSON.stringify(v) : String(v);
      }
    });

    if (Object.keys(updates).length === 0) {
      toast('El contexto actual del Playground no tiene variables generadas aún', 'info');
      return;
    }

    setEditableEnvVars(prev => {
      const next = [...prev];
      Object.entries(updates).forEach(([k, v]) => {
        const idx = next.findIndex(row => row.key.toLowerCase() === k.toLowerCase());
        if (idx >= 0) {
          next[idx] = { ...next[idx], value: v };
        } else {
          next.push({ id: `envvar-${Date.now()}-${k}`, key: k, value: v });
        }
      });
      return next;
    });
    setEnvModified(true);
    toast(`Se sincronizaron ${Object.keys(updates).length} variables del flujo actual`, 'success');
  };

  // Save edited environment variables back to DB
  const handleSaveEnvChanges = async () => {
    if (!activeEnv) return;
    setIsSavingEnv(true);
    try {
      const nextVars: Record<string, string> = {};
      editableEnvVars.forEach(item => {
        if (item.key.trim()) {
          nextVars[item.key.trim()] = item.value;
        }
      });
      const updatedEnv: Environment = {
        ...activeEnv,
        magentoUrl: editableGraphqlUrl,
        magentoRestUrl: editableRestUrl,
        storeCode: editableStoreCode,
        variables: nextVars
      };
      const saved = await api.updateEnvironment(activeEnv.id, updatedEnv);
      setEnvModified(false);
      onEnvironmentUpdated?.(saved);
      toast(`Entorno "${saved.name}" actualizado correctamente`, 'success');
    } catch (err: any) {
      toast(err.message || 'Error guardando variables del entorno', 'error');
    } finally {
      setIsSavingEnv(false);
    }
  };

  // Execute active request
  const handleSendRequest = async () => {
    if (!activeTab || activeTab.isLoading) return;
    const targetTabId = activeTab.tabId;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setTabs(prev => prev.map(t => (t.tabId === targetTabId ? { ...t, isLoading: true } : t)));

    try {
      const effectiveHeaders = [...activeTab.headers];
      if (activeTab.authType === 'bearer' && activeTab.authToken?.trim()) {
        effectiveHeaders.push({
          id: 'studio-auth-bearer',
          key: 'Authorization',
          value: `Bearer ${activeTab.authToken.trim()}`,
          enabled: true
        });
      } else if (activeTab.authType === 'basic' && (activeTab.authUsername || activeTab.authPassword)) {
        const encoded = btoa(`${activeTab.authUsername || ''}:${activeTab.authPassword || ''}`);
        effectiveHeaders.push({
          id: 'studio-auth-basic',
          key: 'Authorization',
          value: `Basic ${encoded}`,
          enabled: true
        });
      } else if (activeTab.authType === 'apikey' && activeTab.authApiKeyName?.trim()) {
        effectiveHeaders.push({
          id: 'studio-auth-apikey',
          key: activeTab.authApiKeyName.trim(),
          value: activeTab.authApiKeyValue || '',
          enabled: true
        });
      }

      const result = await api.executeStudioRequest(
        {
          apiType: activeTab.apiType,
          method: activeTab.method,
          url: activeTab.url,
          query: activeTab.query,
          variablesJson: activeTab.variablesJson,
          body: activeTab.body,
          headers: effectiveHeaders,
          disabledEnvHeaders: activeTab.disabledEnvHeaders,
          environmentId: selectedEnvId,
          variableOverrides: currentVarMap
        },
        controller.signal
      );

      setTabs(prev =>
        prev.map(t => (t.tabId === targetTabId ? { ...t, isLoading: false, result } : t))
      );

      const entry: StudioHistoryEntry = {
        id: `hist-${Date.now().toString(36)}`,
        timestamp: new Date().toISOString(),
        name: activeTab.name,
        apiType: activeTab.apiType,
        method: activeTab.method,
        url: activeTab.url,
        query: activeTab.query,
        variablesJson: activeTab.variablesJson,
        body: activeTab.body,
        headers: activeTab.headers,
        disabledEnvHeaders: activeTab.disabledEnvHeaders,
        status: result.status,
        durationMs: result.durationMs
      };
      setHistory(prev => {
        const next = [entry, ...prev].slice(0, 30);
        try {
          localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
        } catch {}
        return next;
      });
    } catch (err: any) {
      if (err.name === 'AbortError') {
        setTabs(prev => prev.map(t => (t.tabId === targetTabId ? { ...t, isLoading: false } : t)));
        toast('Petición cancelada', 'info');
        return;
      }
      setTabs(prev =>
        prev.map(t =>
          t.tabId === targetTabId
            ? {
                ...t,
                isLoading: false,
                result: {
                  status: 0,
                  statusText: 'Error',
                  durationMs: 0,
                  sizeBytes: 0,
                  responseBody: null,
                  rawResponseBody: '',
                  responseHeaders: {},
                  resolvedRequest: { url: activeTab.url, method: activeTab.method, headers: {} },
                  errorMessage: err.message || 'Error al ejecutar petición'
                }
              }
            : t
        )
      );
    } finally {
      abortControllerRef.current = null;
    }
  };

  // Keyboard shortcuts: Cmd/Ctrl + Enter to send, Cmd/Ctrl + S to save
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSendRequest();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveActiveTab(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Import Postman Collection / cURL / Postman Environment
  const handleImportFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result || ''));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExecuteImport = async () => {
    if (!importText.trim()) {
      toast('Pega el contenido o sube un archivo primero', 'info');
      return;
    }
    setIsImporting(true);
    try {
      if (importTab === 'curl') {
        const parsed = parseCurlCommand(importText);
        const newTab = createEmptyTab(collections[0]?.id || 'col-general', {
          name: parsed.url ? parsed.url.split('/').filter(Boolean).pop()?.split('?')[0] || 'cURL Importado' : 'cURL Importado',
          apiType: parsed.apiType,
          method: parsed.method,
          url: parsed.url,
          query: parsed.query,
          variablesJson: parsed.variablesJson,
          body: parsed.body,
          headers: parsed.headers,
          isDirty: true
        });
        setTabs(prev => [...prev, newTab]);
        setActiveTabId(newTab.tabId);
        setImportModalOpen(false);
        setImportText('');
        toast('Comando cURL importado en nueva pestaña', 'success');
      } else if (importTab === 'collection') {
        const json = JSON.parse(importText);
        const parsed = parsePostmanCollectionToStudio(json);
        if (parsed.requests.length === 0) {
          toast('No se encontraron peticiones dentro de la colección Postman', 'info');
          setIsImporting(false);
          return;
        }
        const newCol = await api.saveStudioCollection({
          id: `col-${Date.now().toString(36)}`,
          name: parsed.collectionName,
          description: parsed.description
        });
        const createdReqs: StudioRequest[] = [];
        for (let i = 0; i < parsed.requests.length; i++) {
          const r = parsed.requests[i];
          const saved = await api.saveStudioRequest({
            ...r,
            id: `req-${Date.now().toString(36)}-${i}`,
            collectionId: newCol.id
          });
          createdReqs.push(saved);
        }
        setCollections(prev => [...prev, newCol]);
        setSavedRequests(prev => [...prev, ...createdReqs]);
        setExpandedCols(prev => ({ ...prev, [newCol.id]: true }));
        if (createdReqs[0]) {
          openSavedRequestInTab(createdReqs[0]);
        }
        setImportModalOpen(false);
        setImportText('');
        toast(`Colección "${newCol.name}" importada con ${createdReqs.length} peticiones`, 'success');
      } else if (importTab === 'environment') {
        const json = JSON.parse(importText);
        const parsedEnv = parsePostmanEnvironment(json);
        const createdEnv = await api.createEnvironment(parsedEnv);
        onEnvironmentCreated?.(createdEnv);
        setSelectedEnvId(createdEnv.id);
        setImportModalOpen(false);
        setImportText('');
        toast(`Entorno "${createdEnv.name}" importado de Postman`, 'success');
      }
    } catch (err: any) {
      toast(err.message || 'Error al importar. Verifica el formato.', 'error');
    } finally {
      setIsImporting(false);
    }
  };

  // Collection CRUD
  const handleCreateCollection = async () => {
    if (!newCollectionName.trim()) return;
    try {
      const created = await api.saveStudioCollection({
        id: `col-${Date.now().toString(36)}`,
        name: newCollectionName.trim()
      });
      setCollections(prev => [...prev, created]);
      setExpandedCols(prev => ({ ...prev, [created.id]: true }));
      setNewCollectionName('');
      setIsCreatingCollection(false);
      toast(`Colección "${created.name}" creada`, 'success');
    } catch (err: any) {
      toast(err.message || 'Error creando colección', 'error');
    }
  };

  const handleRenameCollection = async (col: StudioCollection) => {
    if (!renamingColName.trim()) {
      setRenamingColId(null);
      return;
    }
    try {
      const updated = await api.saveStudioCollection({ ...col, name: renamingColName.trim() });
      setCollections(prev => prev.map(c => (c.id === col.id ? updated : c)));
      setRenamingColId(null);
      toast('Colección renombrada', 'success');
    } catch (err: any) {
      toast(err.message || 'Error renombrando colección', 'error');
    }
  };

  const handleDeleteCollection = async (col: StudioCollection) => {
    if (!confirm(`¿Eliminar la colección "${col.name}" y todas sus peticiones guardadas?`)) return;
    try {
      await api.deleteStudioCollection(col.id);
      setCollections(prev => prev.filter(c => c.id !== col.id));
      setSavedRequests(prev => prev.filter(r => r.collectionId !== col.id));
      toast(`Colección "${col.name}" eliminada`, 'info');
    } catch (err: any) {
      toast(err.message || 'Error eliminando colección', 'error');
    }
  };

  // Save active tab as StudioRequest
  const handleSaveActiveTab = async (forceSaveAs = false) => {
    if (!activeTab) return;
    if (!activeTab.savedRequestId || forceSaveAs) {
      setSaveAsName(activeTab.name);
      setSaveAsColId(activeTab.collectionId || collections[0]?.id || 'col-general');
      setSaveAsModalOpen(true);
      return;
    }

    try {
      const payload: StudioRequest = {
        id: activeTab.savedRequestId,
        collectionId: activeTab.collectionId,
        name: activeTab.name,
        apiType: activeTab.apiType,
        method: activeTab.method,
        url: activeTab.url,
        query: activeTab.query,
        variablesJson: activeTab.variablesJson,
        body: activeTab.body,
        headers: activeTab.headers,
        disabledEnvHeaders: activeTab.disabledEnvHeaders
      };
      const saved = await api.saveStudioRequest(payload);
      setSavedRequests(prev => {
        const exists = prev.some(r => r.id === saved.id);
        return exists ? prev.map(r => (r.id === saved.id ? saved : r)) : [...prev, saved];
      });
      updateActiveTab({ isDirty: false });
      toast(`Petición "${saved.name}" guardada`, 'success');
    } catch (err: any) {
      toast(err.message || 'Error guardando petición', 'error');
    }
  };

  const handleConfirmSaveAs = async () => {
    if (!activeTab || !saveAsName.trim()) return;
    try {
      const newId = `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const payload: StudioRequest = {
        id: newId,
        collectionId: saveAsColId,
        name: saveAsName.trim(),
        apiType: activeTab.apiType,
        method: activeTab.method,
        url: activeTab.url,
        query: activeTab.query,
        variablesJson: activeTab.variablesJson,
        body: activeTab.body,
        headers: activeTab.headers,
        disabledEnvHeaders: activeTab.disabledEnvHeaders
      };
      const saved = await api.saveStudioRequest(payload);
      setSavedRequests(prev => [...prev, saved]);
      setExpandedCols(prev => ({ ...prev, [saveAsColId]: true }));
      updateActiveTab({
        savedRequestId: saved.id,
        collectionId: saved.collectionId,
        name: saved.name,
        isDirty: false
      });
      setSaveAsModalOpen(false);
      toast(`Guardada como "${saved.name}"`, 'success');
    } catch (err: any) {
      toast(err.message || 'Error guardando petición', 'error');
    }
  };

  const handleDeleteSavedRequest = async (reqItem: StudioRequest, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm(`¿Eliminar la petición "${reqItem.name}"?`)) return;
    try {
      await api.deleteStudioRequest(reqItem.id);
      setSavedRequests(prev => prev.filter(r => r.id !== reqItem.id));
      toast(`Petición "${reqItem.name}" eliminada`, 'info');
    } catch (err: any) {
      toast(err.message || 'Error eliminando petición', 'error');
    }
  };

  // Open saved request, variant, or history entry in tab
  const openSavedRequestInTab = (reqItem: StudioRequest) => {
    const existing = tabs.find(t => t.savedRequestId === reqItem.id);
    if (existing) {
      setActiveTabId(existing.tabId);
      return;
    }
    const newTab = createEmptyTab(reqItem.collectionId, {
      savedRequestId: reqItem.id,
      name: reqItem.name,
      apiType: reqItem.apiType,
      method: reqItem.method,
      url: reqItem.url,
      query: reqItem.query,
      variablesJson: reqItem.variablesJson,
      body: reqItem.body,
      headers: reqItem.headers || [],
      disabledEnvHeaders: reqItem.disabledEnvHeaders || [],
      isDirty: false
    });
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.tabId);
  };

  const openVariantInTab = (v: Variant) => {
    const customHeaders: StudioHeaderItem[] = Object.entries(v.customHeaders || {}).map(([k, val], idx) => ({
      id: `vh-${idx}-${Date.now().toString(36)}`,
      key: k,
      value: String(val),
      enabled: true
    }));
    const newTab = createEmptyTab(collections[0]?.id || 'col-general', {
      name: `[Var] ${v.name}`,
      apiType: v.apiType || 'GRAPHQL',
      method: v.method || 'POST',
      url: v.apiType === 'REST' ? (v.endpoint || '') : '',
      query: v.query || '',
      variablesJson: JSON.stringify(v.defaultVariables || {}, null, 2),
      body: v.body || '{}',
      headers: customHeaders,
      disabledEnvHeaders: v.disabledHeaders || [],
      isDirty: true
    });
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.tabId);
    toast(`Variante "${v.name}" abierta en Studio`, 'info');
  };

  const openHistoryInTab = (h: StudioHistoryEntry) => {
    const newTab = createEmptyTab(collections[0]?.id || 'col-general', {
      name: h.name,
      apiType: h.apiType,
      method: h.method,
      url: h.url,
      query: h.query,
      variablesJson: h.variablesJson,
      body: h.body,
      headers: h.headers || [],
      disabledEnvHeaders: h.disabledEnvHeaders || [],
      isDirty: true
    });
    setTabs(prev => [...prev, newTab]);
    setActiveTabId(newTab.tabId);
  };

  const handleCloseTab = (tabId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tabs.length === 1) {
      const fresh = createEmptyTab(collections[0]?.id || 'col-general');
      setTabs([fresh]);
      setActiveTabId(fresh.tabId);
      return;
    }
    const idx = tabs.findIndex(t => t.tabId === tabId);
    const nextTabs = tabs.filter(t => t.tabId !== tabId);
    setTabs(nextTabs);
    if (activeTabId === tabId) {
      setActiveTabId(nextTabs[Math.max(0, idx - 1)].tabId);
    }
  };

  // Resolved URL preview
  const resolvedUrlPreview = useMemo(() => {
    if (!activeTab) return '';
    let raw = activeTab.url.trim();
    const baseGql = editableGraphqlUrl || '';
    const baseRest = editableRestUrl || baseGql;
    if (!raw) {
      raw = activeTab.apiType === 'GRAPHQL' ? baseGql : baseRest;
    } else if (raw.startsWith('/')) {
      const base = activeTab.apiType === 'GRAPHQL' ? baseGql : baseRest;
      raw = `${base.replace(/\/+$/, '')}${raw}`;
    }
    return interpolatePreview(raw, currentVarMap);
  }, [activeTab, editableGraphqlUrl, editableRestUrl, currentVarMap]);

  // REST Query Params parsed from URL
  const urlQueryParams = useMemo(() => {
    if (!activeTab) return { basePath: '', paramsList: [] as Array<{ key: string; value: string }> };
    const parsed = parseUrlToPathAndParams(activeTab.url);
    return {
      basePath: parsed.basePath,
      paramsList: Object.entries(parsed.params).map(([key, value]) => ({ key, value }))
    };
  }, [activeTab?.url]);

  const updateUrlParamsList = (list: Array<{ key: string; value: string }>) => {
    const obj: Record<string, string> = {};
    list.forEach(item => {
      if (item.key !== '') obj[item.key] = item.value;
    });
    updateActiveTab({
      url: buildUrlFromPathAndParams(urlQueryParams.basePath, obj),
      isDirty: true
    });
  };

  // Live cURL generator
  const generatedCurl = useMemo(() => {
    if (!activeTab) return '';
    const url = resolvedUrlPreview || 'https://api.example.com';
    const method = activeTab.apiType === 'GRAPHQL' ? activeTab.method || 'POST' : activeTab.method || 'GET';
    const disabledSet = new Set((activeTab.disabledEnvHeaders || []).map(h => h.toLowerCase()));
    const headersMap: Record<string, string> = {};

    inheritedEnvHeaders.forEach(h => {
      if (!disabledSet.has(h.key.toLowerCase())) {
        headersMap[h.key] = h.resolvedValue;
      }
    });
    activeTab.headers.forEach(h => {
      if (h.enabled && h.key.trim()) {
        headersMap[h.key.trim()] = interpolatePreview(h.value, currentVarMap);
      }
    });

    const lines = [`curl -X ${method} '${url}'`];
    if (!Object.keys(headersMap).some(k => k.toLowerCase() === 'content-type') && method !== 'GET') {
      headersMap['Content-Type'] = 'application/json';
    }
    Object.entries(headersMap).forEach(([k, v]) => {
      lines.push(`  -H '${k}: ${v.replace(/'/g, "'\\''")}'`);
    });

    if (activeTab.apiType === 'GRAPHQL' && method !== 'GET') {
      let varsObj: any = {};
      try {
        varsObj = JSON.parse(interpolatePreview(activeTab.variablesJson || '{}', currentVarMap));
      } catch {}
      const payload = JSON.stringify({
        query: interpolatePreview(activeTab.query, currentVarMap),
        variables: varsObj
      });
      lines.push(`  -d '${payload.replace(/'/g, "'\\''")}'`);
    } else if (method !== 'GET' && method !== 'DELETE' && activeTab.body.trim()) {
      const bodyStr = interpolatePreview(activeTab.body, currentVarMap);
      lines.push(`  -d '${bodyStr.replace(/'/g, "'\\''")}'`);
    }

    return lines.join(' \\\n');
  }, [activeTab, resolvedUrlPreview, inheritedEnvHeaders, currentVarMap]);

  // Auto-generate GraphQL Variables from Schema
  const handleAutoGenerateVariables = () => {
    if (!activeTab || activeTab.apiType !== 'GRAPHQL') return;
    const inputs = GraphQLSchemaService.getOperationInputs(activeTab.query);
    if (!inputs || inputs.length === 0) {
      toast('No se detectaron variables o el schema GraphQL aún no está cargado para este entorno', 'info');
      return;
    }
    const generated = GraphQLSchemaService.generateExampleVariablesJson(inputs);
    updateActiveTab({ variablesJson: generated, isDirty: true });
    toast('Variables generadas desde el schema GraphQL', 'success');
  };

  // Insert GraphQL operation from Schema Explorer
  const handleInsertSchemaOp = (opType: 'query' | 'mutation', opName: string) => {
    const snippet = `${opType} {\n  ${opName} {\n    \n  }\n}`;
    updateActiveTab({
      apiType: 'GRAPHQL',
      method: 'POST',
      query: snippet,
      isDirty: true
    });
    setReqPanelTab('primary');
    toast(`Operación ${opName} insertada`, 'success');
  };

  // Extract a variable from response JSON into editableEnvVars
  const handleSetEnvVarFromResponse = (varName: string, value: string) => {
    setEditableEnvVars(prev => {
      const idx = prev.findIndex(r => r.key.toLowerCase() === varName.toLowerCase());
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], value };
        return next;
      }
      return [...prev, { id: `envvar-${Date.now()}-${varName}`, key: varName, value }];
    });
    setEnvModified(true);
    toast(`Variable {{${varName}}} actualizada en el entorno de sesión`, 'success');
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  // Formatted response text
  const formattedResponseText = useMemo(() => {
    const res = activeTab?.result;
    if (!res) return '';
    if (typeof res.responseBody === 'object' && res.responseBody !== null) {
      return JSON.stringify(res.responseBody, null, 2);
    }
    return res.rawResponseBody || '';
  }, [activeTab?.result]);

  // Quick response assertions
  const quickResponseChecks = useMemo(() => {
    const res = activeTab?.result;
    if (!res) return [];
    const checks: Array<{ name: string; passed: boolean; detail: string }> = [
      {
        name: 'HTTP Status 2xx',
        passed: res.status >= 200 && res.status < 300,
        detail: `Recibido: ${res.status} ${res.statusText}`
      },
      {
        name: 'Latencia < 2000ms',
        passed: res.durationMs < 2000,
        detail: `${res.durationMs} ms`
      }
    ];
    if (activeTab.apiType === 'GRAPHQL' && res.responseBody && typeof res.responseBody === 'object') {
      const errs = res.responseBody.errors;
      checks.push({
        name: 'Sin Errores GraphQL',
        passed: !Array.isArray(errs) || errs.length === 0,
        detail: Array.isArray(errs) && errs.length > 0 ? `${errs.length} error(es): ${errs[0]?.message || ''}` : 'Sin bloque errors[]'
      });
    }
    return checks;
  }, [activeTab?.result, activeTab?.apiType]);

  const filteredRequests = savedRequests.filter(r =>
    r.name.toLowerCase().includes(sidebarSearch.toLowerCase()) ||
    r.url.toLowerCase().includes(sidebarSearch.toLowerCase())
  );

  const filteredVariants = variants.filter(v =>
    v.name.toLowerCase().includes(sidebarSearch.toLowerCase()) ||
    (v.category || '').toLowerCase().includes(sidebarSearch.toLowerCase())
  );

  const filteredHistory = history.filter(h =>
    h.name.toLowerCase().includes(sidebarSearch.toLowerCase()) ||
    h.url.toLowerCase().includes(sidebarSearch.toLowerCase())
  );

  return (
    <div className="h-[calc(100vh-3.5rem)] w-full bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
        {/* TOP HEADER */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-orange-500 to-indigo-600 flex items-center justify-center text-white shadow-sm">
              <Terminal className="w-4.5 h-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  API & GraphQL Studio
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-500/15 text-orange-600 dark:text-orange-400">
                  Postman / GraphiQL
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Ejecuta, administra colecciones y edita variables del entorno en vivo
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Import Postman / cURL Button */}
            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 text-xs font-bold transition-all"
              title="Importar Colección Postman (.json), Entorno Postman o comando cURL"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Importar</span>
            </button>

            {/* Environment Selector + Postman Quick-Look Eye */}
            <div className="relative flex items-center gap-1">
              <div className="flex items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2.5 py-1">
                <Globe className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <select
                  value={selectedEnvId}
                  onChange={e => setSelectedEnvId(e.target.value)}
                  className="text-xs font-semibold bg-transparent text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
                  title="Seleccionar entorno activo para Studio"
                >
                  {environments.map(env => (
                    <option key={env.id} value={env.id} className="bg-white dark:bg-slate-900">
                      {env.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setShowQuickLook(prev => !prev)}
                className={`p-1.5 rounded-xl border transition-all ${
                  showQuickLook || envModified
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                title="Vista rápida y edición de variables del entorno (Quick-Look)"
              >
                <Eye className="w-4 h-4" />
              </button>

              {showQuickLook && (
                <div className="absolute right-0 top-full mt-2 w-[420px] max-w-[90vw] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl z-50 p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Eye className="w-3.5 h-3.5 text-amber-500" />
                        <span>Entorno: {activeEnv?.name || 'N/A'}</span>
                      </h4>
                      <span className="text-[10px] text-slate-400">Edición rápida en vivo</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {activeEnv && (
                        <button
                          type="button"
                          onClick={() => exportEnvironmentToPostman(activeEnv)}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-indigo-600"
                          title="Exportar entorno a Postman (.postman_environment.json)"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowQuickLook(false)}
                        className="p-1 text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
                    {editableEnvVars.length === 0 ? (
                      <div className="text-xs text-slate-400 italic py-4 text-center">
                        Sin variables definidas en este entorno.
                      </div>
                    ) : (
                      editableEnvVars.map(item => (
                        <div key={item.id} className="grid grid-cols-12 gap-1.5 items-center">
                          <input
                            type="text"
                            value={item.key}
                            onChange={e => {
                              setEditableEnvVars(prev =>
                                prev.map(r => (r.id === item.id ? { ...r, key: e.target.value } : r))
                              );
                              setEnvModified(true);
                            }}
                            placeholder="clave"
                            className="col-span-5 px-2 py-1 text-[11px] font-mono font-semibold rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          />
                          <input
                            type="text"
                            value={item.value}
                            onChange={e => {
                              setEditableEnvVars(prev =>
                                prev.map(r => (r.id === item.id ? { ...r, value: e.target.value } : r))
                              );
                              setEnvModified(true);
                            }}
                            placeholder="valor"
                            className="col-span-7 px-2 py-1 text-[11px] font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          />
                        </div>
                      ))
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setEditableEnvVars(prev => [...prev, { id: `envvar-${Date.now()}`, key: '', value: '' }]);
                        setEnvModified(true);
                      }}
                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Agregar variable</span>
                    </button>
                    <button
                      type="button"
                      disabled={!activeEnv || isSavingEnv}
                      onClick={handleSaveEnvChanges}
                      className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold disabled:opacity-50"
                    >
                      {isSavingEnv ? 'Guardando...' : 'Guardar en Entorno'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Environment Variables Button */}
            <button
              type="button"
              onClick={() => setReqPanelTab('envVars')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                reqPanelTab === 'envVars' || envModified
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300 font-bold'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Ver y editar las variables del entorno"
            >
              <Variable className="w-3.5 h-3.5 text-amber-500" />
              <span>Variables ({editableEnvVars.length})</span>
              {envModified && <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />}
            </button>

            {/* GraphQL Schema Docs Toggle */}
            <button
              type="button"
              onClick={() => setShowSchemaDocs(prev => !prev)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                showSchemaDocs
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              title="Explorar Queries y Mutations del Schema GraphQL"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Docs Schema</span>
            </button>

            {/* Split Layout Toggle */}
            <button
              type="button"
              onClick={() => setSplitLayout(prev => (prev === 'vertical' ? 'horizontal' : 'vertical'))}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title={splitLayout === 'vertical' ? 'Cambiar a vista lado a lado' : 'Cambiar a vista arriba/abajo'}
            >
              {splitLayout === 'vertical' ? <Columns2 className="w-4 h-4" /> : <Rows2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* BODY: LEFT SIDEBAR + CENTER WORKSPACE + OPTIONAL SCHEMA DOCS */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* LEFT SIDEBAR: COLLECTIONS / VARIANTS / HISTORY */}
          <aside className="w-72 border-r border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 flex flex-col shrink-0">
            {/* Sidebar Section Tabs */}
            <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 p-1.5 gap-1 bg-slate-100/70 dark:bg-slate-950">
              <button
                type="button"
                onClick={() => setSidebarSection('collections')}
                className={`py-1.5 text-[11px] font-bold rounded-lg transition-all ${
                  sidebarSection === 'collections'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Colecciones
              </button>
              <button
                type="button"
                onClick={() => setSidebarSection('variants')}
                className={`py-1.5 text-[11px] font-bold rounded-lg transition-all ${
                  sidebarSection === 'variants'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Variantes
              </button>
              <button
                type="button"
                onClick={() => setSidebarSection('history')}
                className={`py-1.5 text-[11px] font-bold rounded-lg transition-all ${
                  sidebarSection === 'history'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Historial
              </button>
            </div>

            {/* Search & Create Actions */}
            <div className="p-2.5 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={sidebarSearch}
                  onChange={e => setSidebarSearch(e.target.value)}
                  placeholder="Buscar..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                />
              </div>

              {sidebarSection === 'collections' && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const newTab = createEmptyTab(collections[0]?.id || 'col-general');
                      setTabs(prev => [...prev, newTab]);
                      setActiveTabId(newTab.tabId);
                    }}
                    className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nueva Petición</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsCreatingCollection(prev => !prev)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                    title="Nueva Colección"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {isCreatingCollection && sidebarSection === 'collections' && (
                <div className="flex items-center gap-1 pt-1">
                  <input
                    type="text"
                    autoFocus
                    value={newCollectionName}
                    onChange={e => setNewCollectionName(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleCreateCollection()}
                    placeholder="Nombre de colección..."
                    className="flex-1 px-2 py-1 text-xs rounded-lg bg-white dark:bg-slate-900 border border-indigo-400 text-slate-800 dark:text-slate-200 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCollection}
                    className="px-2 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                  >
                    OK
                  </button>
                </div>
              )}
            </div>

            {/* Sidebar List Content */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {sidebarSection === 'collections' && (
                collections.map(col => {
                  const isOpenCol = !!expandedCols[col.id];
                  const colRequests = filteredRequests.filter(r => r.collectionId === col.id);
                  return (
                    <div key={col.id} className="space-y-0.5">
                      <div className="group flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800/70 cursor-pointer">
                        {renamingColId === col.id ? (
                          <input
                            type="text"
                            autoFocus
                            value={renamingColName}
                            onChange={e => setRenamingColName(e.target.value)}
                            onBlur={() => handleRenameCollection(col)}
                            onKeyDown={e => e.key === 'Enter' && handleRenameCollection(col)}
                            className="flex-1 px-1.5 py-0.5 text-xs rounded bg-white dark:bg-slate-900 border border-indigo-400"
                          />
                        ) : (
                          <div
                            onClick={() => setExpandedCols(prev => ({ ...prev, [col.id]: !prev[col.id] }))}
                            className="flex-1 flex items-center gap-1.5 min-w-0"
                          >
                            {isOpenCol ? (
                              <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            ) : (
                              <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            )}
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
                              {col.name}
                            </span>
                            <span className="text-[10px] text-slate-400 font-mono">({colRequests.length})</span>
                          </div>
                        )}

                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={e => {
                              e.stopPropagation();
                              const colReqs = savedRequests.filter(r => r.collectionId === col.id);
                              exportStudioCollectionToPostman(col, colReqs);
                              toast(`Colección "${col.name}" exportada para Postman`, 'success');
                            }}
                            className="p-1 text-slate-400 hover:text-orange-500"
                            title="Exportar colección a Postman (.json)"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingColId(col.id);
                              setRenamingColName(col.name);
                            }}
                            className="p-1 text-slate-400 hover:text-indigo-500"
                            title="Renombrar colección"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                          {collections.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleDeleteCollection(col)}
                              className="p-1 text-slate-400 hover:text-rose-500"
                              title="Eliminar colección"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isOpenCol && (
                        <div className="pl-3 space-y-0.5">
                          {colRequests.length === 0 ? (
                            <div className="text-[11px] text-slate-400 italic px-2 py-1">
                              Sin peticiones guardadas
                            </div>
                          ) : (
                            colRequests.map(reqItem => (
                              <div
                                key={reqItem.id}
                                onClick={() => openSavedRequestInTab(reqItem)}
                                className={`group flex items-center justify-between px-2 py-1.5 rounded-lg cursor-pointer transition-colors ${
                                  activeTab?.savedRequestId === reqItem.id
                                    ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                                    : 'hover:bg-slate-200/50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
                                      reqItem.apiType === 'GRAPHQL'
                                        ? 'bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400'
                                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {reqItem.apiType === 'GRAPHQL' ? 'GQL' : reqItem.method}
                                  </span>
                                  <span className="text-xs font-medium truncate">{reqItem.name}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={e => handleDeleteSavedRequest(reqItem, e)}
                                  className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-rose-500"
                                  title="Eliminar petición"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}

              {sidebarSection === 'variants' && (
                <div className="space-y-1">
                  {filteredVariants.map(v => (
                    <div
                      key={v.id}
                      onClick={() => openVariantInTab(v)}
                      className="flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
                              (v.apiType || 'GRAPHQL') === 'GRAPHQL'
                                ? 'bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400'
                                : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {(v.apiType || 'GRAPHQL') === 'GRAPHQL' ? 'GQL' : v.method || 'GET'}
                          </span>
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {v.name}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 block truncate mt-0.5">
                          {v.category}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {sidebarSection === 'history' && (
                <div className="space-y-1">
                  {filteredHistory.length === 0 ? (
                    <div className="text-xs text-slate-400 italic text-center py-6">
                      No hay ejecuciones recientes en Studio
                    </div>
                  ) : (
                    filteredHistory.map(h => (
                      <div
                        key={h.id}
                        onClick={() => openHistoryInTab(h)}
                        className="px-2.5 py-2 rounded-lg hover:bg-slate-200/60 dark:hover:bg-slate-800/60 cursor-pointer space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {h.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                              h.status >= 200 && h.status < 300
                                ? 'bg-emerald-500/15 text-emerald-600'
                                : 'bg-rose-500/15 text-rose-500'
                            }`}
                          >
                            {h.status || 'ERR'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                          <span>{h.apiType === 'GRAPHQL' ? 'GQL' : h.method}</span>
                          <span>{h.durationMs}ms</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>

          {/* CENTER WORKSPACE */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {/* OPEN TABS BAR */}
            <div className="flex items-center gap-1 px-3 pt-2 border-b border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-950/60 overflow-x-auto shrink-0">
              {tabs.map(tab => {
                const isActive = tab.tabId === activeTabId;
                return (
                  <div
                    key={tab.tabId}
                    onClick={() => setActiveTabId(tab.tabId)}
                    className={`group flex items-center gap-2 px-3 py-1.5 rounded-t-xl border-t border-x text-xs font-semibold cursor-pointer transition-all max-w-[200px] shrink-0 ${
                      isActive
                        ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white -mb-px pb-2'
                        : 'bg-transparent border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    <span
                      className={`text-[9px] font-mono font-bold ${
                        tab.apiType === 'GRAPHQL' ? 'text-fuchsia-500' : 'text-emerald-500'
                      }`}
                    >
                      {tab.apiType === 'GRAPHQL' ? 'GQL' : tab.method}
                    </span>
                    <span className="truncate">{tab.name}</span>
                    {tab.isDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />}
                    <button
                      type="button"
                      onClick={e => handleCloseTab(tab.tabId, e)}
                      className="opacity-60 hover:opacity-100 text-slate-400 hover:text-rose-500"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => {
                  const newTab = createEmptyTab(collections[0]?.id || 'col-general');
                  setTabs(prev => [...prev, newTab]);
                  setActiveTabId(newTab.tabId);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0"
                title="Abrir nueva pestaña"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {/* REQUEST BAR (Postman Breadcrumbs + Unified Method/URL/Send) */}
            {activeTab && (
              <div className="p-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 shrink-0">
                {/* Breadcrumb + Editable Request Name + Save */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-slate-400 font-medium flex items-center gap-1">
                      <Folder className="w-3.5 h-3.5 text-amber-500" />
                      {collections.find(c => c.id === activeTab.collectionId)?.name || 'General'}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={activeTab.name}
                      onChange={e => updateActiveTab({ name: e.target.value, isDirty: true })}
                      className="px-2 py-0.5 text-xs font-bold rounded-lg bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 focus:bg-slate-50 dark:focus:bg-slate-950 border border-transparent focus:border-indigo-500 text-slate-900 dark:text-white focus:outline-none min-w-[180px]"
                      placeholder="Nombre de petición"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Protocol Toggle */}
                    <div className="flex items-center bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => updateActiveTab({ apiType: 'GRAPHQL', method: 'POST', isDirty: true })}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-all ${
                          activeTab.apiType === 'GRAPHQL'
                            ? 'bg-fuchsia-600 text-white shadow-2xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        GraphQL
                      </button>
                      <button
                        type="button"
                        onClick={() => updateActiveTab({ apiType: 'REST', isDirty: true })}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-all ${
                          activeTab.apiType === 'REST'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        REST
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSaveActiveTab(false)}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold"
                      title="Guardar petición (Cmd/Ctrl + S)"
                    >
                      <Save className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Save</span>
                    </button>

                    {activeTab.savedRequestId && (
                      <button
                        type="button"
                        onClick={() => handleSaveActiveTab(true)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold"
                        title="Guardar como nueva petición"
                      >
                        Save As...
                      </button>
                    )}
                  </div>
                </div>

                {/* Unified Postman-style Method + URL + Send Bar */}
                <div className="flex items-stretch gap-2">
                  <div className="flex-1 flex items-center rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus-within:ring-2 focus-within:ring-indigo-500/40 focus-within:border-indigo-500 overflow-hidden">
                    <select
                      value={activeTab.method}
                      onChange={e => updateActiveTab({ method: e.target.value as HttpMethod, isDirty: true })}
                      className={`px-3 py-2 text-xs font-mono font-extrabold bg-slate-100/80 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 focus:outline-none cursor-pointer ${METHOD_COLOR_CLASSES[activeTab.method]}`}
                    >
                      {activeTab.apiType === 'GRAPHQL' ? (
                        <>
                          <option value="POST">POST</option>
                          <option value="GET">GET</option>
                        </>
                      ) : (
                        <>
                          <option value="GET">GET</option>
                          <option value="POST">POST</option>
                          <option value="PUT">PUT</option>
                          <option value="PATCH">PATCH</option>
                          <option value="DELETE">DELETE</option>
                        </>
                      )}
                    </select>

                    <input
                      type="text"
                      value={activeTab.url}
                      onChange={e => updateActiveTab({ url: e.target.value, isDirty: true })}
                      placeholder={
                        activeTab.apiType === 'GRAPHQL'
                          ? `Enter request URL (por defecto: ${editableGraphqlUrl || '{{magentoUrl}}'})`
                          : `Enter request URL (/V1/... o ${editableRestUrl || '{{magentoRestUrl}}'})`
                      }
                      className="flex-1 px-3 py-2 text-xs font-mono bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                    />
                  </div>

                  {activeTab.isLoading ? (
                    <button
                      type="button"
                      onClick={() => abortControllerRef.current?.abort()}
                      className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Cancel</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSendRequest}
                      className="flex items-center gap-1.5 px-6 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md shadow-blue-600/20"
                      title="Enviar petición (Cmd/Ctrl + Enter)"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Send</span>
                    </button>
                  )}
                </div>

                {/* Resolved URL Preview */}
                <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono px-1">
                  <span className="truncate">
                    <strong className="text-slate-500 dark:text-slate-300">Resuelta:</strong>{' '}
                    {resolvedUrlPreview || '(Define URL en el entorno o arriba)'}
                  </span>
                  <span className="shrink-0 text-[10px] text-slate-400">Cmd/Ctrl+Enter Enviar · Cmd/Ctrl+S Guardar</span>
                </div>
              </div>
            )}

            {/* SPLIT REQUEST & RESPONSE PANES */}
            {activeTab && (
              <div
                className={`flex-1 flex min-h-0 overflow-hidden ${
                  splitLayout === 'vertical' ? 'flex-col' : 'flex-row'
                }`}
              >
                {/* REQUEST BUILDER PANE */}
                <div
                  className={`flex flex-col min-h-0 min-w-0 overflow-hidden ${
                    splitLayout === 'vertical'
                      ? 'flex-1 border-b border-slate-200 dark:border-slate-800'
                      : 'flex-1 border-r border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {/* Request Sub-tabs */}
                  <div className="flex items-center gap-1 px-4 pt-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 shrink-0 overflow-x-auto">
                    <button
                      type="button"
                      onClick={() => setReqPanelTab('primary')}
                      className={`px-3 py-1.5 text-xs font-bold border-b-2 transition-colors ${
                        reqPanelTab === 'primary'
                          ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {activeTab.apiType === 'GRAPHQL' ? 'Query / Mutation' : `Params (${urlQueryParams.paramsList.length})`}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReqPanelTab('secondary')}
                      className={`px-3 py-1.5 text-xs font-bold border-b-2 transition-colors ${
                        reqPanelTab === 'secondary'
                          ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {activeTab.apiType === 'GRAPHQL' ? 'Variables (JSON)' : 'Body (JSON)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReqPanelTab('auth')}
                      className={`px-3 py-1.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-1 ${
                        reqPanelTab === 'auth'
                          ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <KeyRound className="w-3 h-3" />
                      <span>Auth</span>
                      {activeTab.authType && activeTab.authType !== 'inherit' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReqPanelTab('headers')}
                      className={`px-3 py-1.5 text-xs font-bold border-b-2 transition-colors ${
                        reqPanelTab === 'headers'
                          ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      Headers ({inheritedEnvHeaders.length + activeTab.headers.filter(h => h.enabled).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setReqPanelTab('envVars')}
                      className={`px-3 py-1.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 ${
                        reqPanelTab === 'envVars'
                          ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <span>Variables Entorno ({editableEnvVars.length})</span>
                      {envModified && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setReqPanelTab('curl')}
                      className={`px-3 py-1.5 text-xs font-bold border-b-2 transition-colors ${
                        reqPanelTab === 'curl'
                          ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      cURL
                    </button>
                  </div>

                  {/* Request Sub-tab Content */}
                  <div className="flex-1 overflow-y-auto p-4">
                    {reqPanelTab === 'primary' && (
                      activeTab.apiType === 'GRAPHQL' ? (
                        <CodeEditor
                          value={activeTab.query}
                          onChange={val => updateActiveTab({ query: val, isDirty: true })}
                          language="graphql"
                          environmentId={selectedEnvId}
                          defaultExpanded={true}
                          compactHeight="220px"
                          expandedHeight="100%"
                          placeholder="Escribe tu query o mutation GraphQL..."
                        />
                      ) : (
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                              Query Parameters (URL)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                updateUrlParamsList([...urlQueryParams.paramsList, { key: '', value: '' }]);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Agregar Param</span>
                            </button>
                          </div>
                          {urlQueryParams.paramsList.length === 0 ? (
                            <div className="text-xs text-slate-400 italic p-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-center">
                              No hay query params en la URL. Agrega uno arriba o escribe ?param=valor directo en la URL.
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {urlQueryParams.paramsList.map((p, idx) => (
                                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                                  <input
                                    type="text"
                                    value={p.key}
                                    onChange={e => {
                                      const next = [...urlQueryParams.paramsList];
                                      next[idx] = { ...next[idx], key: e.target.value };
                                      updateUrlParamsList(next);
                                    }}
                                    placeholder="Key"
                                    className="col-span-5 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                                  />
                                  <input
                                    type="text"
                                    value={p.value}
                                    onChange={e => {
                                      const next = [...urlQueryParams.paramsList];
                                      next[idx] = { ...next[idx], value: e.target.value };
                                      updateUrlParamsList(next);
                                    }}
                                    placeholder="Value (soporta {{variable}})"
                                    className="col-span-6 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      updateUrlParamsList(urlQueryParams.paramsList.filter((_, i) => i !== idx));
                                    }}
                                    className="col-span-1 p-1.5 text-slate-400 hover:text-rose-500 flex justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )
                    )}

                    {reqPanelTab === 'secondary' && (
                      activeTab.apiType === 'GRAPHQL' ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] text-slate-400">
                              Usa <code className="font-mono text-indigo-500">{'{{variable}}'}</code> para inyectar valores del entorno.
                            </span>
                            <button
                              type="button"
                              onClick={handleAutoGenerateVariables}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>Auto-generar desde Schema</span>
                            </button>
                          </div>
                          <CodeEditor
                            value={activeTab.variablesJson}
                            onChange={val => updateActiveTab({ variablesJson: val, isDirty: true })}
                            language="json"
                            graphqlQuery={activeTab.query}
                            environmentId={selectedEnvId}
                            defaultExpanded={true}
                            compactHeight="200px"
                            expandedHeight="100%"
                            placeholder="{}"
                          />
                        </div>
                      ) : (
                        <CodeEditor
                          value={activeTab.body}
                          onChange={val => updateActiveTab({ body: val, isDirty: true })}
                          language="json"
                          defaultExpanded={true}
                          compactHeight="220px"
                          expandedHeight="100%"
                          placeholder='{"key": "{{value}}"}'
                        />
                      )
                    )}

                    {reqPanelTab === 'auth' && (
                      <div className="space-y-4 max-w-xl">
                        <div className="space-y-1.5">
                          <label className="text-xs font-bold text-slate-600 dark:text-slate-300 block">
                            Tipo de Autorización (Authorization)
                          </label>
                          <select
                            value={activeTab.authType || 'inherit'}
                            onChange={e => updateActiveTab({ authType: e.target.value as StudioAuthType, isDirty: true })}
                            className="w-full px-3 py-2 text-xs font-semibold rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          >
                            <option value="inherit">Heredar del Entorno (Inherit from Environment)</option>
                            <option value="bearer">Bearer Token</option>
                            <option value="basic">Basic Auth (Username / Password)</option>
                            <option value="apikey">API Key (Header)</option>
                          </select>
                        </div>

                        {(!activeTab.authType || activeTab.authType === 'inherit') && (
                          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                            Esta petición heredará automáticamente los headers de autorización configurados en el entorno activo (<strong>{activeEnv?.name || 'N/A'}</strong>).
                          </div>
                        )}

                        {activeTab.authType === 'bearer' && (
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block">
                              Token (soporta {'{{token}}'} o {'{{customerToken}}'})
                            </label>
                            <input
                              type="text"
                              value={activeTab.authToken || ''}
                              onChange={e => updateActiveTab({ authToken: e.target.value, isDirty: true })}
                              placeholder="{{token}}"
                              className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                            />
                          </div>
                        )}

                        {activeTab.authType === 'basic' && (
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block">Username</label>
                              <input
                                type="text"
                                value={activeTab.authUsername || ''}
                                onChange={e => updateActiveTab({ authUsername: e.target.value, isDirty: true })}
                                className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block">Password</label>
                              <input
                                type="password"
                                value={activeTab.authPassword || ''}
                                onChange={e => updateActiveTab({ authPassword: e.target.value, isDirty: true })}
                                className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                              />
                            </div>
                          </div>
                        )}

                        {activeTab.authType === 'apikey' && (
                          <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block">Header Key</label>
                              <input
                                type="text"
                                value={activeTab.authApiKeyName || ''}
                                onChange={e => updateActiveTab({ authApiKeyName: e.target.value, isDirty: true })}
                                placeholder="X-Api-Key"
                                className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 block">Value</label>
                              <input
                                type="text"
                                value={activeTab.authApiKeyValue || ''}
                                onChange={e => updateActiveTab({ authApiKeyValue: e.target.value, isDirty: true })}
                                placeholder="{{apiKey}}"
                                className="w-full px-3 py-2 text-xs font-mono rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {reqPanelTab === 'headers' && (
                      <div className="space-y-5">
                        {/* Inherited Environment Headers */}
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              Cabeceras Heredadas del Entorno ({activeEnv?.name || 'N/A'})
                            </span>
                            <span className="text-[11px] text-slate-400">
                              Desmarca para omitir en esta petición
                            </span>
                          </div>
                          {inheritedEnvHeaders.length === 0 ? (
                            <div className="text-xs text-slate-400 italic p-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                              Este entorno no tiene cabeceras configuradas.
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              {inheritedEnvHeaders.map(h => {
                                const isDisabled = activeTab.disabledEnvHeaders.some(
                                  d => d.toLowerCase() === h.key.toLowerCase()
                                );
                                return (
                                  <label
                                    key={h.key}
                                    className={`flex items-center justify-between gap-3 px-3 py-2 rounded-xl border text-xs cursor-pointer ${
                                      isDisabled
                                        ? 'bg-slate-50/40 dark:bg-slate-950/20 border-slate-200/60 dark:border-slate-800/60 opacity-50 line-through'
                                        : 'bg-slate-50 dark:bg-slate-950/50 border-slate-200 dark:border-slate-800'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <input
                                        type="checkbox"
                                        checked={!isDisabled}
                                        onChange={() => {
                                          const next = isDisabled
                                            ? activeTab.disabledEnvHeaders.filter(d => d.toLowerCase() !== h.key.toLowerCase())
                                            : [...activeTab.disabledEnvHeaders, h.key];
                                          updateActiveTab({ disabledEnvHeaders: next, isDirty: true });
                                        }}
                                        className="accent-indigo-600 rounded"
                                      />
                                      <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                                        {h.key}
                                      </span>
                                    </div>
                                    <span className="font-mono text-slate-500 dark:text-slate-400 truncate max-w-md">
                                      {h.resolvedValue}
                                    </span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Custom Request Headers */}
                        <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              Cabeceras Personalizadas de la Petición
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateActiveTab({
                                  headers: [
                                    ...activeTab.headers,
                                    { id: `h-${Date.now()}`, key: '', value: '', enabled: true }
                                  ],
                                  isDirty: true
                                })
                              }
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Agregar Header</span>
                            </button>
                          </div>

                          {activeTab.headers.length === 0 ? (
                            <div className="text-xs text-slate-400 italic p-3 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-center">
                              Sin cabeceras personalizadas. Puedes agregar o sobrescribir cabeceras del entorno aquí.
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {activeTab.headers.map(h => (
                                <div key={h.id} className="grid grid-cols-12 gap-2 items-center">
                                  <div className="col-span-1 flex justify-center">
                                    <input
                                      type="checkbox"
                                      checked={h.enabled}
                                      onChange={e =>
                                        updateActiveTab({
                                          headers: activeTab.headers.map(item =>
                                            item.id === h.id ? { ...item, enabled: e.target.checked } : item
                                          ),
                                          isDirty: true
                                        })
                                      }
                                      className="accent-indigo-600"
                                    />
                                  </div>
                                  <input
                                    type="text"
                                    value={h.key}
                                    onChange={e =>
                                      updateActiveTab({
                                        headers: activeTab.headers.map(item =>
                                          item.id === h.id ? { ...item, key: e.target.value } : item
                                        ),
                                        isDirty: true
                                      })
                                    }
                                    placeholder="Header (ej. Authorization)"
                                    className="col-span-5 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                                  />
                                  <input
                                    type="text"
                                    value={h.value}
                                    onChange={e =>
                                      updateActiveTab({
                                        headers: activeTab.headers.map(item =>
                                          item.id === h.id ? { ...item, value: e.target.value } : item
                                        ),
                                        isDirty: true
                                      })
                                    }
                                    placeholder="Valor (soporta {{variable}})"
                                    className="col-span-5 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateActiveTab({
                                        headers: activeTab.headers.filter(item => item.id !== h.id),
                                        isDirty: true
                                      })
                                    }
                                    className="col-span-1 p-1.5 text-slate-400 hover:text-rose-500 flex justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* EDITABLE ENVIRONMENT & VARIABLES PANEL */}
                    {reqPanelTab === 'envVars' && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/50 rounded-xl p-3">
                          <div className="text-xs text-amber-900 dark:text-amber-200">
                            <span className="font-bold">Entorno activo: {activeEnv?.name || 'Ninguno'}</span>
                            <p className="text-[11px] opacity-80">
                              Edita cualquier variable aquí para probar al instante, o presiona "Guardar en Entorno" para persistir los cambios.
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {executionContext && (
                              <button
                                type="button"
                                onClick={handleSyncContextVars}
                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold hover:bg-indigo-50"
                                title="Traer cartId, token, orderNumber y variables extraídas del flujo actual"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>Sincronizar Flujo</span>
                              </button>
                            )}
                            {envModified && (
                              <button
                                type="button"
                                onClick={() => resetEditableEnvFromSource(activeEnv)}
                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 text-[11px] font-semibold"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Descartar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={!activeEnv || isSavingEnv}
                              onClick={handleSaveEnvChanges}
                              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold shadow-xs disabled:opacity-50"
                            >
                              <Save className="w-3 h-3" />
                              <span>{isSavingEnv ? 'Guardando...' : 'Guardar en Entorno'}</span>
                            </button>
                          </div>
                        </div>

                        {/* Endpoints & StoreCode */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-slate-500">URL GraphQL (magentoUrl)</label>
                            <input
                              type="text"
                              value={editableGraphqlUrl}
                              onChange={e => {
                                setEditableGraphqlUrl(e.target.value);
                                setEnvModified(true);
                              }}
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-slate-500">URL REST (magentoRestUrl)</label>
                            <input
                              type="text"
                              value={editableRestUrl}
                              onChange={e => {
                                setEditableRestUrl(e.target.value);
                                setEnvModified(true);
                              }}
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] font-bold text-slate-500">Store Code (storeCode)</label>
                            <input
                              type="text"
                              value={editableStoreCode}
                              onChange={e => {
                                setEditableStoreCode(e.target.value);
                                setEnvModified(true);
                              }}
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                            />
                          </div>
                        </div>

                        {/* Key-Value Variables Table */}
                        <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                              Variables {'{{clave}}'} del Entorno
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setEditableEnvVars(prev => [
                                  ...prev,
                                  { id: `envvar-${Date.now()}`, key: '', value: '' }
                                ]);
                                setEnvModified(true);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Nueva Variable</span>
                            </button>
                          </div>

                          {editableEnvVars.length === 0 ? (
                            <div className="text-xs text-slate-400 italic p-4 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl text-center">
                              No hay variables definidas en este entorno. Agrega una nueva arriba.
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {editableEnvVars.map(item => (
                                <div key={item.id} className="grid grid-cols-12 gap-2 items-center">
                                  <input
                                    type="text"
                                    value={item.key}
                                    onChange={e => {
                                      setEditableEnvVars(prev =>
                                        prev.map(row => (row.id === item.id ? { ...row, key: e.target.value } : row))
                                      );
                                      setEnvModified(true);
                                    }}
                                    placeholder="Nombre (ej. cartId, sku)"
                                    className="col-span-4 px-2.5 py-1.5 text-xs font-mono font-semibold rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                                  />
                                  <input
                                    type="text"
                                    value={item.value}
                                    onChange={e => {
                                      setEditableEnvVars(prev =>
                                        prev.map(row => (row.id === item.id ? { ...row, value: e.target.value } : row))
                                      );
                                      setEnvModified(true);
                                    }}
                                    placeholder="Valor"
                                    className="col-span-7 px-2.5 py-1.5 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditableEnvVars(prev => prev.filter(row => row.id !== item.id));
                                      setEnvModified(true);
                                    }}
                                    className="col-span-1 p-1.5 text-slate-400 hover:text-rose-500 flex justify-center"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {reqPanelTab === 'curl' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                            Comando cURL Generado (con variables resueltas)
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy('curl', generatedCurl)}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold"
                          >
                            {copiedKey === 'curl' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                            <span>{copiedKey === 'curl' ? 'Copiado' : 'Copiar cURL'}</span>
                          </button>
                        </div>
                        <pre className="p-4 rounded-xl bg-slate-950 text-emerald-300 font-mono text-xs overflow-x-auto whitespace-pre-wrap break-all border border-slate-800">
                          {generatedCurl}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>

                {/* RESPONSE PANE */}
                <div className="flex-1 flex flex-col min-h-0 min-w-0 bg-slate-50/40 dark:bg-slate-950/30 overflow-hidden">
                  {/* Response Header & Stats */}
                  <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 shrink-0">
                    <div className="flex items-center gap-1">
                      {(['body', 'headers', 'sent', 'tests'] as ResponsePanelTab[]).map(t => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setResPanelTab(t)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${
                            resPanelTab === t
                              ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
                              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                          }`}
                        >
                          {t === 'body' && 'Respuesta'}
                          {t === 'headers' && `Headers (${Object.keys(activeTab.result?.responseHeaders || {}).length})`}
                          {t === 'sent' && 'Request Enviado'}
                          {t === 'tests' && 'Checks & Extraer'}
                        </button>
                      ))}
                    </div>

                    {activeTab.result && (
                      <div className="flex items-center gap-2 text-xs font-mono">
                        <span
                          className={`px-2 py-0.5 rounded-md font-bold ${
                            activeTab.result.status >= 200 && activeTab.result.status < 300
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/15 text-rose-500'
                          }`}
                        >
                          {activeTab.result.status || 'ERR'} {activeTab.result.statusText}
                        </span>
                        <span className="text-slate-500 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {activeTab.result.durationMs}ms
                        </span>
                        <span className="text-slate-400">{formatBytes(activeTab.result.sizeBytes)}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy('resp', formattedResponseText)}
                          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700"
                          title="Copiar respuesta"
                        >
                          {copiedKey === 'resp' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Response Body / Tabs Content */}
                  <div className="flex-1 overflow-y-auto p-4">
                    {activeTab.isLoading ? (
                      <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-2 py-12">
                        <RefreshCw className="w-6 h-6 animate-spin text-indigo-500" />
                        <span className="text-xs font-semibold">Ejecutando petición contra {activeEnv?.name || 'entorno'}...</span>
                      </div>
                    ) : !activeTab.result ? (
                      <div className="h-full flex flex-col items-center justify-center text-slate-400 gap-2 py-12 text-center">
                        <Terminal className="w-8 h-8 opacity-30" />
                        <span className="text-xs">Presiona <strong>Enviar</strong> (o Cmd/Ctrl + Enter) para ver la respuesta aquí.</span>
                      </div>
                    ) : (
                      <>
                        {activeTab.result.errorMessage && resPanelTab === 'body' && (
                          <div className="mb-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-mono">
                            {activeTab.result.errorMessage}
                          </div>
                        )}

                        {resPanelTab === 'body' && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
                                {(['pretty', 'raw', 'preview'] as ResponseViewMode[]).map(mode => (
                                  <button
                                    key={mode}
                                    type="button"
                                    onClick={() => setResponseViewMode(mode)}
                                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold capitalize transition-all ${
                                      responseViewMode === mode
                                        ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                                    }`}
                                  >
                                    {mode === 'pretty' ? 'Pretty' : mode === 'raw' ? 'Raw' : 'Preview'}
                                  </button>
                                ))}
                              </div>

                              {responseViewMode !== 'preview' && (
                                <input
                                  type="text"
                                  value={responseSearch}
                                  onChange={e => setResponseSearch(e.target.value)}
                                  placeholder="Filtrar líneas en la respuesta..."
                                  className="w-64 px-2.5 py-1 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                                />
                              )}
                            </div>

                            {responseViewMode === 'preview' ? (
                              <iframe
                                title="Response HTML Preview"
                                sandbox=""
                                srcDoc={activeTab.result.rawResponseBody || '<pre>(Respuesta vacía)</pre>'}
                                className="w-full h-72 rounded-xl border border-slate-200 dark:border-slate-800 bg-white"
                              />
                            ) : (
                              <pre className="p-3.5 rounded-xl bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto border border-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                                {(() => {
                                  const text = responseViewMode === 'raw'
                                    ? (activeTab.result.rawResponseBody || '')
                                    : formattedResponseText;
                                  if (!text) return '(Respuesta vacía)';
                                  if (!responseSearch.trim()) return text;
                                  return text
                                    .split('\n')
                                    .filter(line => line.toLowerCase().includes(responseSearch.toLowerCase()))
                                    .join('\n') || '(Sin coincidencias)';
                                })()}
                              </pre>
                            )}
                          </div>
                        )}

                        {resPanelTab === 'headers' && (
                          <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
                            <table className="w-full text-xs font-mono">
                              <tbody>
                                {Object.entries(activeTab.result.responseHeaders || {}).map(([k, v]) => (
                                  <tr key={k} className="border-b border-slate-100 dark:border-slate-800 last:border-0">
                                    <td className="px-3 py-2 font-bold text-slate-700 dark:text-slate-300 w-1/3">{k}</td>
                                    <td className="px-3 py-2 text-slate-500 dark:text-slate-400 break-all">{v}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {resPanelTab === 'sent' && (
                          <div className="space-y-3 text-xs font-mono">
                            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                              <span className="text-slate-400 block text-[10px] uppercase font-sans font-bold mb-1">URL y Método</span>
                              <span className="font-bold text-indigo-600 dark:text-indigo-400 mr-2">
                                {activeTab.result.resolvedRequest.method}
                              </span>
                              <span className="break-all text-slate-800 dark:text-slate-200">
                                {activeTab.result.resolvedRequest.url}
                              </span>
                            </div>
                            <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                              <span className="text-slate-400 block text-[10px] uppercase font-sans font-bold mb-1">Headers Enviados</span>
                              <pre className="text-slate-700 dark:text-slate-300 overflow-x-auto">
                                {JSON.stringify(activeTab.result.resolvedRequest.headers, null, 2)}
                              </pre>
                            </div>
                            {activeTab.result.resolvedRequest.body !== undefined && (
                              <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                                <span className="text-slate-400 block text-[10px] uppercase font-sans font-bold mb-1">Payload Enviado</span>
                                <pre className="text-slate-700 dark:text-slate-300 overflow-x-auto">
                                  {typeof activeTab.result.resolvedRequest.body === 'string'
                                    ? activeTab.result.resolvedRequest.body
                                    : JSON.stringify(activeTab.result.resolvedRequest.body, null, 2)}
                                </pre>
                              </div>
                            )}
                          </div>
                        )}

                        {resPanelTab === 'tests' && (
                          <div className="space-y-4">
                            <div className="space-y-2">
                              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                                Validaciones Automáticas
                              </span>
                              {quickResponseChecks.map((chk, idx) => (
                                <div
                                  key={idx}
                                  className={`flex items-center justify-between p-2.5 rounded-xl border text-xs ${
                                    chk.passed
                                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  <div className="flex items-center gap-2 font-bold">
                                    {chk.passed ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                                    <span>{chk.name}</span>
                                  </div>
                                  <span className="font-mono text-[11px]">{chk.detail}</span>
                                </div>
                              ))}
                            </div>

                            {/* Quick Extract Token/CartId to Environment */}
                            {activeTab.result.responseBody && typeof activeTab.result.responseBody === 'object' && (
                              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 block">
                                  Guardar dato de respuesta en Entorno
                                </span>
                                <div className="flex flex-wrap gap-2">
                                  {(() => {
                                    const jsonStr = JSON.stringify(activeTab.result.responseBody);
                                    const tokenMatch = jsonStr.match(/"token"\s*:\s*"([^"]+)"/);
                                    const cartMatch = jsonStr.match(/"createEmptyCart"\s*:\s*"([^"]+)"/) || jsonStr.match(/"cartId"\s*:\s*"([^"]+)"/);
                                    const orderMatch = jsonStr.match(/"order_number"\s*:\s*"([^"]+)"/);
                                    const suggestions: Array<{ label: string; key: string; val: string }> = [];
                                    if (tokenMatch) suggestions.push({ label: 'Guardar {{token}}', key: 'token', val: tokenMatch[1] });
                                    if (cartMatch) suggestions.push({ label: 'Guardar {{cartId}}', key: 'cartId', val: cartMatch[1] });
                                    if (orderMatch) suggestions.push({ label: 'Guardar {{orderNumber}}', key: 'orderNumber', val: orderMatch[1] });
                                    if (suggestions.length === 0) {
                                      return (
                                        <span className="text-xs text-slate-400 italic">
                                          Puedes copiar valores de la respuesta y pegarlos en la pestaña "Variables Entorno".
                                        </span>
                                      );
                                    }
                                    return suggestions.map(s => (
                                      <button
                                        key={s.key}
                                        type="button"
                                        onClick={() => handleSetEnvVarFromResponse(s.key, s.val)}
                                        className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 text-xs font-bold border border-amber-500/30"
                                      >
                                        {s.label}
                                      </button>
                                    ));
                                  })()}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT DRAWER: GRAPHIQL SCHEMA EXPLORER */}
          {showSchemaDocs && (
            <aside className="w-80 border-l border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-col shrink-0">
              <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Schema Explorer</span>
                </span>
                <button
                  type="button"
                  onClick={() => refreshSchemaExplorer(true)}
                  disabled={isLoadingSchema}
                  className="p-1 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
                  title="Refrescar introspección del entorno"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSchema ? 'animate-spin' : ''}`} />
                </button>
              </div>

              <div className="p-2.5 border-b border-slate-200 dark:border-slate-800">
                <input
                  type="text"
                  value={schemaSearch}
                  onChange={e => setSchemaSearch(e.target.value)}
                  placeholder="Buscar query o mutation..."
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <div className="flex-1 overflow-y-auto p-3 space-y-4 text-xs">
                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1.5">
                    Queries ({schemaOps.queries.length})
                  </h4>
                  <div className="space-y-1">
                    {schemaOps.queries
                      .filter(q => q.name.toLowerCase().includes(schemaSearch.toLowerCase()))
                      .slice(0, 60)
                      .map(q => (
                        <div
                          key={q.name}
                          onClick={() => handleInsertSchemaOp('query', q.name)}
                          className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer space-y-0.5"
                          title="Clic para insertar en el editor"
                        >
                          <div className="font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
                            {q.name}
                          </div>
                          {q.args && (
                            <div className="font-mono text-[10px] text-slate-400 truncate">({q.args})</div>
                          )}
                        </div>
                      ))}
                  </div>
                </div>

                <div>
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-fuchsia-600 dark:text-fuchsia-400 mb-1.5">
                    Mutations ({schemaOps.mutations.length})
                  </h4>
                  <div className="space-y-1">
                    {schemaOps.mutations
                      .filter(m => m.name.toLowerCase().includes(schemaSearch.toLowerCase()))
                      .slice(0, 60)
                      .map(m => (
                        <div
                          key={m.name}
                          onClick={() => handleInsertSchemaOp('mutation', m.name)}
                          className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-fuchsia-400 cursor-pointer space-y-0.5"
                          title="Clic para insertar en el editor"
                        >
                          <div className="font-mono font-bold text-slate-800 dark:text-slate-200 truncate">
                            {m.name}
                          </div>
                          {m.args && (
                            <div className="font-mono text-[10px] text-slate-400 truncate">({m.args})</div>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              </div>
            </aside>
          )}
        </div>

      {/* SAVE AS MODAL */}
      {saveAsModalOpen && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Guardar Petición en Colección
            </h3>
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Nombre</label>
                <input
                  type="text"
                  autoFocus
                  value={saveAsName}
                  onChange={e => setSaveAsName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Colección</label>
                <select
                  value={saveAsColId}
                  onChange={e => setSaveAsColId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                >
                  {collections.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSaveAsModalOpen(false)}
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmSaveAs}
                className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IMPORT POSTMAN / cURL MODAL */}
      {importModalOpen && (
        <div className="fixed inset-0 z-[110] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-indigo-500" />
                  <span>Importar desde Postman o cURL</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sube un archivo JSON o pega directamente el contenido
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setImportTab('collection')}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  importTab === 'collection'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                    : 'text-slate-500'
                }`}
              >
                Colección Postman (.json)
              </button>
              <button
                type="button"
                onClick={() => setImportTab('curl')}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  importTab === 'curl'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                    : 'text-slate-500'
                }`}
              >
                Comando cURL
              </button>
              <button
                type="button"
                onClick={() => setImportTab('environment')}
                className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  importTab === 'environment'
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-2xs'
                    : 'text-slate-500'
                }`}
              >
                Entorno Postman (.json)
              </button>
            </div>

            {importTab !== 'curl' && (
              <label className="flex items-center justify-center gap-2 p-3 rounded-xl border border-dashed border-indigo-300 dark:border-indigo-700 bg-indigo-50/50 dark:bg-indigo-950/20 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 cursor-pointer text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <Upload className="w-4 h-4" />
                <span>Seleccionar archivo .json desde tu equipo</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  onChange={handleImportFileUpload}
                  className="hidden"
                />
              </label>
            )}

            <textarea
              value={importText}
              onChange={e => setImportText(e.target.value)}
              rows={9}
              placeholder={
                importTab === 'curl'
                  ? "curl -X POST 'https://example.com/graphql' -H 'Content-Type: application/json' -d '{\"query\":\"{ storeConfig { store_code } }\"}'"
                  : 'Pega aquí el JSON exportado desde Postman...'
              }
              className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isImporting || !importText.trim()}
                onClick={handleExecuteImport}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50"
              >
                {isImporting ? 'Importando...' : 'Importar Ahora'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
