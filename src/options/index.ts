/**
 * Options page logic
 * Handles agent configuration and management
 */

import log from '../lib/logger';
import './styles.css';
import {
  ConfigStorage,
  type AgentConfig,
  type AIProvider,
  type MCPConfig,
  type ReasoningConfig,
} from '../lib/storage/config';
import { getRemoteMCPManager } from '../lib/mcp/manager';
import type { MCPServerStatus } from '../lib/mcp/manager';
import { initializeWebMCPScripts } from './webmcp-scripts';
import { initializeCommands } from './commands';
import { openModal, closeModal, setupBackdropHandler } from './modal-manager';
import { initializeBackupRestore } from './backup-restore';
import {
  createCard,
  setupModalFooter,
  showModalStatus,
  type Badge,
  type Detail,
} from './card-component';

// Get config storage instance
const configStorage = ConfigStorage.getInstance();
let editingAgentId: string | null = null;
let apiKeyFieldInteracted = false;
const ORIGINAL_MAX_TOKENS_KEY = 'data-original-max-tokens';

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  await renderAgents();
  await loadLogLevel();
  await loadMCPConfig();
  await initializeWebMCPScripts();
  await initializeCommands();
  await initializeBackupRestore();
});

async function renderAgents() {
  const agentsList = document.getElementById('agents-list');
  const noAgents = document.getElementById('no-agents');

  if (!agentsList || !noAgents) {
    log.error('Required DOM elements not found for rendering agents');
    return;
  }

  const agents = await configStorage.getAgents();

  // Clear existing content
  agentsList.innerHTML = '';

  if (agents.length === 0) {
    agentsList.classList.add('hidden');
    noAgents.classList.remove('hidden');
    return;
  }

  agentsList.classList.remove('hidden');
  noAgents.classList.add('hidden');

  // Render agent cards
  agents.forEach((agent) => {
    const card = createAgentCard(agent);
    agentsList.appendChild(card);
  });
}

function createAgentCard(agent: AgentConfig): HTMLElement {
  const badges: Badge[] = [
    {
      text: agent.provider.toUpperCase(),
      className: `provider-badge provider-${agent.provider}`,
    },
  ];

  if (agent.isDefault) {
    badges.push({
      text: 'DEFAULT',
      className: 'default-badge',
    });
  }

  const details: Detail[] = [
    { label: 'Model:', value: agent.model, valueClassName: 'monospace' },
    { label: 'Temperature:', value: agent.temperature.toString() },
    { label: 'Max Tokens:', value: agent.maxTokens.toString() },
  ];

  return createCard({
    id: agent.id,
    title: agent.name,
    subtitle: agent.description,
    badges,
    details,
    onEdit: () => openEditModal(agent.id),
  });
}

function setupEventListeners() {
  // Create agent button
  document.getElementById('create-agent')?.addEventListener('click', () => openCreateModal());

  // Modal controls
  document
    .getElementById('modal-close')
    ?.addEventListener('click', () => closeModal('agent-modal'));
  setupBackdropHandler('agent-modal');

  // Log level selection
  document.getElementById('log-level')?.addEventListener('change', updateLogLevel);

  // API key validation - only show errors after user interaction
  const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  if (apiKeyInput) {
    apiKeyInput.addEventListener('input', () => {
      apiKeyFieldInteracted = true;
      validateCurrentApiKey(true);
    });

    apiKeyInput.addEventListener('blur', () => {
      // Only validate on blur if they've interacted or field has value
      if (apiKeyFieldInteracted || apiKeyInput.value) {
        validateCurrentApiKey(true);
      }
    });
  }

  document.getElementById('agent-endpoint')?.addEventListener('input', () => {
    updateApiKeyRequirement();
    // Always validate endpoint changes to show the positive "optional" message
    validateCurrentApiKey(true);
  });
  document.getElementById('agent-provider')?.addEventListener('change', () => {
    updateModelPlaceholder();
    updateReasoningVisibility();
    handleBuiltinAIConstraints();
  });
  document.getElementById('agent-model')?.addEventListener('input', () => {
    validateModelReasoning();
  });

  // Reasoning configuration
  document.getElementById('reasoning-enabled')?.addEventListener('change', toggleReasoningSettings);

  // MCP configuration
  document.getElementById('test-mcp-config')?.addEventListener('click', testMCPConfig);

  // Auto-save MCP config on change with validation
  const mcpConfigTextarea = document.getElementById('mcp-config') as HTMLTextAreaElement;
  if (mcpConfigTextarea) {
    let saveTimeout: number | undefined;
    mcpConfigTextarea.addEventListener('input', () => {
      // Debounce auto-save
      if (saveTimeout) clearTimeout(saveTimeout);
      saveTimeout = window.setTimeout(async () => {
        await saveMCPConfigWithValidation();
      }, 1000);
    });
  }
}

function openCreateModal() {
  editingAgentId = null;
  apiKeyFieldInteracted = false; // Reset interaction flag
  const modalTitle = document.getElementById('modal-title');
  if (modalTitle) {
    modalTitle.textContent = 'New Agent';
  }
  clearForm();

  // For new agents, API key is required by default (no endpoint yet)
  const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  if (apiKeyInput) {
    apiKeyInput.setAttribute('required', 'required');
  }
  updateApiKeyRequirement();

  // Setup modal footer (no delete for new agents)
  setupModalFooter({
    modalId: 'agent-modal',
    onSave: saveAgent,
    onTest: testCurrentAgent,
  });

  openModal('agent-modal', () => {
    editingAgentId = null;
  });
}

async function openEditModal(agentId: string) {
  editingAgentId = agentId;
  apiKeyFieldInteracted = false; // Reset interaction flag
  const modalTitle = document.getElementById('modal-title');
  if (modalTitle) {
    modalTitle.textContent = 'Edit Agent';
  }
  await populateForm(agentId);

  // Get agent for delete confirmation
  const agent = await configStorage.getAgent(agentId);

  // Setup modal footer with delete button for editing
  setupModalFooter({
    modalId: 'agent-modal',
    onSave: saveAgent,
    onTest: testCurrentAgent,
    onDelete: agent
      ? () => {
          if (window.confirm(`Delete agent "${agent.name}"? This cannot be undone.`)) {
            deleteAgent(agentId);
          }
        }
      : undefined,
  });

  openModal('agent-modal', () => {
    editingAgentId = null;
  });
}

async function populateForm(agentId: string) {
  const agent = await configStorage.getAgent(agentId);
  if (!agent) return;

  const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  const endpointValue = agent.endpoint || '';

  (document.getElementById('agent-name') as HTMLInputElement).value = agent.name;
  (document.getElementById('agent-description') as HTMLInputElement).value =
    agent.description || '';
  (document.getElementById('agent-provider') as HTMLSelectElement).value = agent.provider;
  apiKeyInput.value = agent.apiKey || '';
  (document.getElementById('agent-model') as HTMLInputElement).value = agent.model;
  (document.getElementById('agent-endpoint') as HTMLInputElement).value = endpointValue;
  (document.getElementById('agent-system-prompt') as HTMLTextAreaElement).value =
    agent.systemPrompt;
  (document.getElementById('agent-temperature') as HTMLInputElement).value =
    agent.temperature.toString();
  (document.getElementById('agent-max-tokens') as HTMLInputElement).value =
    agent.maxTokens.toString();
  (document.getElementById('agent-is-default') as HTMLInputElement).checked =
    agent.isDefault || false;

  // Populate reasoning configuration
  populateReasoningConfig(agent);

  // Update UI state
  updateApiKeyRequirement();
  updateReasoningVisibility();
  validateModelReasoning();
  await handleBuiltinAIConstraints();
  // Show validation state for existing agents (they already have valid data)
  validateCurrentApiKey(true);
}

function clearForm() {
  (document.getElementById('agent-name') as HTMLInputElement).value = '';
  (document.getElementById('agent-description') as HTMLInputElement).value = '';
  (document.getElementById('agent-provider') as HTMLSelectElement).value = '';
  (document.getElementById('agent-api-key') as HTMLInputElement).value = '';
  (document.getElementById('agent-model') as HTMLInputElement).value = '';
  (document.getElementById('agent-endpoint') as HTMLInputElement).value = '';
  (document.getElementById('agent-system-prompt') as HTMLTextAreaElement).value =
    'You are an assistant embedded in a browser tab. User prompts typically refer to the current tab unless stated otherwise. Use your tools to query page content when you need it.';
  (document.getElementById('agent-temperature') as HTMLInputElement).value = '0.7';
  (document.getElementById('agent-max-tokens') as HTMLInputElement).value = '4000';
  (document.getElementById('agent-is-default') as HTMLInputElement).checked = false;

  // Clear reasoning configuration
  clearReasoningConfig();

  // Clear API key hint but DON'T validate yet
  const hintEl = document.querySelector('.api-key-hint');
  if (hintEl) hintEl.textContent = '';
  updateApiKeyRequirement();
}

// closeModal is now imported from modal-manager

async function saveAgent() {
  const form = document.getElementById('agent-form') as HTMLFormElement;
  const endpointInput = document.getElementById('agent-endpoint') as HTMLInputElement;
  const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  const endpointValue = endpointInput.value.trim();

  // Update required attribute based on endpoint presence
  if (endpointValue) {
    apiKeyInput.removeAttribute('required');
  } else {
    apiKeyInput.setAttribute('required', 'required');
  }

  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }

  try {
    // Collect reasoning configuration
    const reasoningConfig = collectReasoningConfig();

    // Get API key value, can be empty string if using custom endpoint
    const apiKeyValue = apiKeyInput.value;

    const agentData: Omit<AgentConfig, 'id'> = {
      name: (document.getElementById('agent-name') as HTMLInputElement).value.trim(),
      description:
        (document.getElementById('agent-description') as HTMLInputElement).value.trim() ||
        undefined,
      provider: (document.getElementById('agent-provider') as HTMLSelectElement)
        .value as AIProvider,
      apiKey: apiKeyValue || undefined, // Set to undefined if empty
      model: (document.getElementById('agent-model') as HTMLInputElement).value.trim(),
      endpoint: endpointValue || undefined,
      systemPrompt: (document.getElementById('agent-system-prompt') as HTMLTextAreaElement).value,
      temperature: parseFloat(
        (document.getElementById('agent-temperature') as HTMLInputElement).value
      ),
      maxTokens: parseInt(
        (document.getElementById('agent-max-tokens') as HTMLInputElement).value,
        10
      ),
      isDefault: (document.getElementById('agent-is-default') as HTMLInputElement).checked,
      reasoning: reasoningConfig,
    };

    if (editingAgentId) {
      await configStorage.updateAgent(editingAgentId, agentData);
      showStatus('Agent updated successfully!', 'success');
    } else {
      await configStorage.addAgent(agentData);
      showStatus('Agent created successfully!', 'success');
    }

    // Notify background script of config change
    const newConfig = await configStorage.get();
    await chrome.runtime.sendMessage({
      type: 'SAVE_CONFIG',
      config: newConfig,
    } as const);

    closeModal('agent-modal');
    await renderAgents();
  } catch (error) {
    log.error('Failed to save agent:', error);
    showStatus('Failed to save agent', 'error');
  }
}

async function testCurrentAgent() {
  const form = document.getElementById('agent-form') as HTMLFormElement;
  const endpointInput = document.getElementById('agent-endpoint') as HTMLInputElement;
  const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  const endpointValue = endpointInput.value.trim();

  // Update required attribute based on endpoint presence
  if (endpointValue) {
    apiKeyInput.removeAttribute('required');
  } else {
    apiKeyInput.setAttribute('required', 'required');
  }

  if (!form.checkValidity()) {
    form.reportValidity();
    return;
  }

  showModalStatus('agent-modal', 'Testing connection...', 'info');

  try {
    const provider = (document.getElementById('agent-provider') as HTMLSelectElement)
      .value as AIProvider;
    const apiKey = apiKeyInput.value;
    const model = (document.getElementById('agent-model') as HTMLInputElement).value.trim();

    // Test the connection directly without saving temp agent
    const result = await new Promise<{ success: boolean; message: string }>((resolve, reject) => {
      chrome.runtime.sendMessage(
        {
          type: 'TEST_NEW_CONNECTION',
          provider,
          apiKey: apiKey || undefined, // Allow undefined for custom endpoints
          model,
          endpoint: endpointValue || undefined,
        } as const,
        (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(response);
        }
      );
    });

    if (!result) {
      showModalStatus('agent-modal', 'No response from background script', 'error');
      return;
    }

    if (result.success) {
      showModalStatus('agent-modal', result.message, 'success');
    } else {
      showModalStatus('agent-modal', result.message || 'Connection test failed', 'error');
    }
  } catch (error) {
    log.error('Connection test error:', error);
    showModalStatus('agent-modal', 'Failed to test connection', 'error');
  }
}

async function deleteAgent(agentId: string) {
  try {
    await configStorage.deleteAgent(agentId);
    showStatus('Agent deleted successfully', 'success');

    // Notify background script of config change
    const newConfig = await configStorage.get();
    await chrome.runtime.sendMessage({
      type: 'SAVE_CONFIG',
      config: newConfig,
    } as const);

    closeModal('agent-modal');
    await renderAgents();
  } catch (error) {
    log.error('Failed to delete agent:', error);
    showStatus('Failed to delete agent', 'error');
  }
}

// Log level management
async function loadLogLevel() {
  try {
    const config = await configStorage.get();
    const logLevelSelect = document.getElementById('log-level') as HTMLSelectElement;
    if (logLevelSelect && config.logLevel) {
      logLevelSelect.value = config.logLevel;
    }
  } catch (error) {
    log.error('Failed to load log level:', error);
  }
}

async function updateLogLevel() {
  const select = document.getElementById('log-level') as HTMLSelectElement;
  const selectedLogLevel = select.value;

  try {
    await configStorage.set({ logLevel: selectedLogLevel });
    showStatus(`Log level set to ${selectedLogLevel.toUpperCase()}`, 'success');
  } catch (error) {
    log.error('Failed to update log level:', error);
    showStatus('Failed to update log level', 'error');
  }
}

function updateApiKeyRequirement() {
  const endpointInput = document.getElementById('agent-endpoint') as HTMLInputElement;
  const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  const endpoint = endpointInput?.value?.trim();

  if (!apiKeyInput) return;

  // Simple logic: key is optional when proxy URL exists
  if (endpoint) {
    apiKeyInput.removeAttribute('required');
    // Also clear any validation state from the browser
    apiKeyInput.setCustomValidity('');
  } else {
    apiKeyInput.setAttribute('required', 'required');
  }
}

function validateCurrentApiKey(showErrors = true) {
  const keyInput = document.getElementById('agent-api-key') as HTMLInputElement;
  const endpointInput = document.getElementById('agent-endpoint') as HTMLInputElement;
  const hintEl = document.querySelector('.api-key-hint') as HTMLElement;

  if (!hintEl) return;

  const key = keyInput?.value;
  const endpoint = endpointInput?.value?.trim();

  // If custom endpoint is provided, key is optional
  if (endpoint) {
    hintEl.textContent = '✓ Key optional with proxy URL';
    hintEl.className = 'api-key-hint valid';
    return;
  }

  // No custom endpoint - key is required
  if (!key) {
    // Only show error if explicitly requested (user interaction or save attempt)
    if (showErrors) {
      hintEl.textContent = 'API key required';
      hintEl.className = 'api-key-hint invalid';
    } else {
      hintEl.textContent = '';
      hintEl.className = 'api-key-hint';
    }
  } else {
    hintEl.textContent = '✓ Key provided';
    hintEl.className = 'api-key-hint valid';
  }
}

/**
 * Reads the initial 'max' value from the HTML attribute and caches it
 * to a data attribute so it can be restored later. This ensures we don't lose
 * the original value after the first time the script changes 'max'.
 * @returns The original max token limit for non-ChromeAI providers.
 */
function cacheOriginalMaxTokens(): number {
    const maxTokensInput = document.getElementById('agent-max-tokens') as HTMLInputElement;
    if (!maxTokensInput) return 200000; // Default fallback if element is missing

    // Check if the value has already been cached
    let cachedValue = maxTokensInput.getAttribute(ORIGINAL_MAX_TOKENS_KEY);
    
    if (!cachedValue) {
        // Read the value set in the HTML's 'max' attribute (e.g., "200000")
        const originalMax = maxTokensInput.getAttribute('max') || '200000';
        
        // Store it for later restoration
        maxTokensInput.setAttribute(ORIGINAL_MAX_TOKENS_KEY, originalMax);
        cachedValue = originalMax;
    }
    
    return parseInt(cachedValue, 10);
}

async function handleBuiltinAIConstraints() {
    const providerSelect = document.getElementById('agent-provider') as HTMLSelectElement;
    const apiKeyInput = document.getElementById('agent-api-key') as HTMLInputElement;
    const modelInput = document.getElementById('agent-model') as HTMLInputElement;
    const maxTokensInput = document.getElementById('agent-max-tokens') as HTMLInputElement;
    const agentEndpointInput = document.getElementById('agent-endpoint') as HTMLInputElement;
    const reasoningCheckbox = document.getElementById('reasoning-enabled') as HTMLInputElement;

    const apiKeyGroup = apiKeyInput.closest('.form-group') as HTMLElement | null;
    const modelGroup = modelInput.closest('.form-group') as HTMLElement | null;
    const agentEndpointGroup = agentEndpointInput.closest('.form-group') as HTMLElement | null;
    const reasoningGroup = reasoningCheckbox.closest('.form-group') as HTMLElement | null;

    const isBuiltinAI = providerSelect.value === 'builtinai';

    // --- 1. Disable API Key and Model fields ---
    if (apiKeyGroup && modelGroup) {
        if (isBuiltinAI) {
            // Disable and remove 'required' for API Key
            apiKeyInput.disabled = true;
            apiKeyInput.removeAttribute('required');
            apiKeyInput.value = 'N/A'; // API key is required even if it's unnecessary 
            apiKeyGroup.style.opacity = '0.5';

            // Disable and remove 'required' for Model
            modelInput.disabled = true;
            modelInput.removeAttribute('required');
            modelInput.value = '';
            modelGroup.style.opacity = '0.5';

            // Clear API key hint
            const hintEl = document.querySelector('.api-key-hint');
            if (hintEl) hintEl.textContent = '';
        } else {
            // Enable and restore 'required'
            apiKeyInput.disabled = false;
            apiKeyInput.setAttribute('required', 'required');
            apiKeyInput.value = ''; // Clear value for security/correctness
            apiKeyGroup.style.opacity = '1';

            modelInput.disabled = false;
            modelInput.setAttribute('required', 'required');
            // Do NOT clear modelInput.value here, as it may be pre-populated by populateForm
            modelGroup.style.opacity = '1';
        }
    }

    // --- 2. Disable agent endpoint ---
    if (agentEndpointGroup) {
      if (isBuiltinAI) {
            agentEndpointInput.disabled = true;
            agentEndpointGroup.style.opacity = '0.5';
        } else {
            agentEndpointInput.disabled = false;
            agentEndpointGroup.style.opacity = '1';
        }
    }

    // --- 4. Disable Reasoning Checkbox ---
    if (reasoningCheckbox && reasoningGroup) {
        reasoningCheckbox.disabled = isBuiltinAI;
        if (isBuiltinAI) {
            reasoningCheckbox.checked = false; // Force unchecked
            reasoningGroup.style.opacity = '0.5';
            
            // Also explicitly hide the reasoning settings container
            document.getElementById('reasoning-settings')?.classList.add('hidden');
        } else {
            reasoningGroup.style.opacity = '1';
        }
    }

    const nonBuiltinAIMaxTokens = cacheOriginalMaxTokens();
    const BUILTIN_AI_MAX_TOKENS = 9000; // TODO: should use session.inputQuota

    // --- 2. Change Max Tokens Max Value ---
    if (maxTokensInput) {
        const newMaxValue = isBuiltinAI ? BUILTIN_AI_MAX_TOKENS : nonBuiltinAIMaxTokens;
        maxTokensInput.setAttribute('max', newMaxValue.toString());

        // Reset value if it exceeds the new limit (e.g., editing an agent)
        if (parseInt(maxTokensInput.value) > newMaxValue) {
            maxTokensInput.value = isBuiltinAI ? '9000' : '4000';
        }
    }
}

function updateModelPlaceholder() {
  const providerSelect = document.getElementById('agent-provider') as HTMLSelectElement;
  const modelInput = document.getElementById('agent-model') as HTMLInputElement;

  const provider = providerSelect.value;
  const placeholders = {
    openai: 'e.g., gpt-5, gpt-5-mini, gpt-4o, o1-preview',
    anthropic: 'e.g., claude-opus-4-20250514, claude-sonnet-4-20250514, claude-3-5-sonnet',
    google: 'e.g., gemini-2.5-pro, gemini-2.5-flash, gemini-2.0-flash',
  };

  modelInput.placeholder = placeholders[provider as keyof typeof placeholders] || '';
}

function showStatus(message: string, type: 'success' | 'error' | 'info') {
  const statusEl = document.getElementById('status-message');
  if (!statusEl) return;

  statusEl.textContent = message;
  statusEl.className = `status-message ${type}`;
  statusEl.style.display = 'block';

  // Auto-hide after 3 seconds for success/info, 5 seconds for errors
  setTimeout(
    () => {
      statusEl.style.display = 'none';
    },
    type === 'error' ? 5000 : 3000
  );
}

// MCP Configuration Functions
async function loadMCPConfig() {
  const mcpConfigTextarea = document.getElementById('mcp-config') as HTMLTextAreaElement;
  if (!mcpConfigTextarea) return;

  try {
    const config = await configStorage.get();
    if (config.mcpConfig) {
      mcpConfigTextarea.value = JSON.stringify(config.mcpConfig, null, 2);
    }
  } catch (error) {
    log.error('Failed to load MCP configuration:', error);
  }
}

async function testMCPConfig() {
  const mcpConfigTextarea = document.getElementById('mcp-config') as HTMLTextAreaElement;
  const statusDiv = document.getElementById('mcp-status');
  const statusContent = document.getElementById('mcp-status-content');

  if (!mcpConfigTextarea || !statusDiv || !statusContent) return;

  try {
    // Parse the JSON config
    const configText = mcpConfigTextarea.value.trim();
    if (!configText) {
      showStatus('Please enter an MCP configuration', 'error');
      return;
    }

    const mcpConfig: MCPConfig = JSON.parse(configText);

    // Validate the structure
    if (!mcpConfig.mcpServers || typeof mcpConfig.mcpServers !== 'object') {
      showStatus('Invalid configuration: mcpServers must be an object', 'error');
      return;
    }

    if (Array.isArray(mcpConfig.mcpServers)) {
      showStatus('mcpServers should be an object with server names as keys, not an array', 'error');
      return;
    }

    // Validate each server configuration
    for (const [serverName, serverConfig] of Object.entries(mcpConfig.mcpServers)) {
      // Check transport type
      if (!serverConfig.transport) {
        showStatus(`Server "${serverName}": missing "transport" field`, 'error');
        return;
      }

      if (serverConfig.transport !== 'http') {
        showStatus(
          `Server "${serverName}": only "http" transport is supported (got "${serverConfig.transport}")`,
          'error'
        );
        return;
      }

      // Check URL is present and valid
      if (!serverConfig.url) {
        showStatus(`Server "${serverName}": missing "url" field`, 'error');
        return;
      }

      try {
        const url = new URL(serverConfig.url);
        if (!url.protocol.startsWith('http')) {
          showStatus(`Server "${serverName}": URL must use http or https protocol`, 'error');
          return;
        }
      } catch (urlError) {
        if (urlError instanceof TypeError) {
          showStatus(`Server "${serverName}": invalid URL format "${serverConfig.url}"`, 'error');
          return;
        }
        throw urlError;
      }
    }

    showStatus('Testing MCP connections...', 'info');

    // Test connections using the Remote MCP manager
    const remoteMCPManager = getRemoteMCPManager();
    const statuses = await remoteMCPManager.loadConfig(mcpConfig);

    // Display the results
    displayMCPStatus(statuses);
    statusDiv.classList.remove('hidden');

    // Show success/error message
    const connectedCount = statuses.filter((s) => s.status === 'connected').length;
    const totalCount = statuses.length;

    if (connectedCount === totalCount) {
      showStatus(`All ${totalCount} server(s) connected successfully!`, 'success');
    } else if (connectedCount > 0) {
      showStatus(`Connected to ${connectedCount} of ${totalCount} server(s)`, 'info');
    } else {
      showStatus('Failed to connect to any servers', 'error');
    }
  } catch (error) {
    log.error('Failed to test MCP configuration:', error);
    if (error instanceof SyntaxError) {
      showStatus('Invalid JSON format', 'error');
    } else {
      showStatus(
        `Test failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        'error'
      );
    }
  }
}

/**
 * Validate and auto-save MCP configuration
 * Shows inline validation errors and saves automatically when valid
 */
async function saveMCPConfigWithValidation() {
  const mcpConfigTextarea = document.getElementById('mcp-config') as HTMLTextAreaElement;
  const errorElement = document.getElementById('mcp-config-error');
  if (!mcpConfigTextarea || !errorElement) return;

  // Clear previous error
  errorElement.textContent = '';
  errorElement.classList.remove('show');
  mcpConfigTextarea.classList.remove('invalid');

  try {
    const configText = mcpConfigTextarea.value.trim();

    // Allow saving empty config
    if (!configText) {
      await configStorage.set({ mcpConfig: undefined });
      log.debug('MCP configuration cleared');
      return;
    }

    // Parse and validate the JSON
    const mcpConfig: MCPConfig = JSON.parse(configText);

    // Validate the structure
    if (!mcpConfig.mcpServers || typeof mcpConfig.mcpServers !== 'object') {
      throw new Error('Configuration must include "mcpServers" object');
    }

    // Validate that it's not an array (common mistake)
    if (Array.isArray(mcpConfig.mcpServers)) {
      throw new Error('mcpServers should be an object with server names as keys, not an array');
    }

    // Validate each server configuration
    for (const [serverName, serverConfig] of Object.entries(mcpConfig.mcpServers)) {
      // Check transport type
      if (!serverConfig.transport) {
        throw new Error(`Server "${serverName}": missing "transport" field`);
      }

      if (serverConfig.transport !== 'http') {
        throw new Error(
          `Server "${serverName}": only "http" transport is supported (got "${serverConfig.transport}")`
        );
      }

      // Check URL is present and valid
      if (!serverConfig.url) {
        throw new Error(`Server "${serverName}": missing "url" field`);
      }

      try {
        const url = new URL(serverConfig.url);
        if (!url.protocol.startsWith('http')) {
          throw new Error('URL must use http or https protocol');
        }
      } catch (urlError) {
        if (urlError instanceof TypeError) {
          throw new Error(`Server "${serverName}": invalid URL format "${serverConfig.url}"`);
        }
        throw urlError;
      }
    }

    // Save the configuration
    await configStorage.set({ mcpConfig });
    log.debug('MCP configuration auto-saved');
  } catch (error) {
    log.debug('MCP configuration validation failed:', error);

    // Show inline error
    mcpConfigTextarea.classList.add('invalid');
    errorElement.classList.add('show');

    if (error instanceof SyntaxError) {
      errorElement.textContent = 'Invalid JSON format. Please check your syntax.';
    } else if (error instanceof Error) {
      errorElement.textContent = error.message;
    } else {
      errorElement.textContent = 'Invalid configuration';
    }
  }
}

function displayMCPStatus(statuses: MCPServerStatus[]) {
  const statusContent = document.getElementById('mcp-status-content');
  if (!statusContent) return;

  statusContent.innerHTML = '';

  for (const status of statuses) {
    const serverDiv = document.createElement('div');
    serverDiv.className = `mcp-server-status ${status.status}`;

    const nameDiv = document.createElement('div');
    nameDiv.className = 'mcp-server-name';
    nameDiv.textContent = `${status.status === 'connected' ? '✅' : '❌'} ${status.name}`;
    serverDiv.appendChild(nameDiv);

    if (status.error) {
      const errorDiv = document.createElement('div');
      errorDiv.className = 'mcp-server-error';
      errorDiv.textContent = `Error: ${status.error}`;
      serverDiv.appendChild(errorDiv);
    }

    if (status.tools && status.tools.length > 0) {
      const toolsDiv = document.createElement('div');
      toolsDiv.className = 'mcp-server-tools';
      toolsDiv.innerHTML = `<div style="margin-bottom: 4px;">Tools (${status.tools.length}):</div>`;

      for (const tool of status.tools) {
        const toolDiv = document.createElement('div');
        toolDiv.className = 'mcp-tool-item';
        toolDiv.textContent = tool.name;

        if (tool.description) {
          const descDiv = document.createElement('div');
          descDiv.className = 'mcp-tool-description';
          descDiv.textContent = tool.description;
          toolDiv.appendChild(descDiv);
        }

        toolsDiv.appendChild(toolDiv);
      }

      serverDiv.appendChild(toolsDiv);
    }

    statusContent.appendChild(serverDiv);
  }
}

function toggleReasoningSettings() {
  const enabled = (document.getElementById('reasoning-enabled') as HTMLInputElement)?.checked;
  const settingsDiv = document.getElementById('reasoning-settings');

  if (settingsDiv) {
    if (enabled) {
      settingsDiv.classList.remove('hidden');
    } else {
      settingsDiv.classList.add('hidden');
    }
  }
}

function updateReasoningVisibility() {
  const provider = (document.getElementById('agent-provider') as HTMLSelectElement)?.value;

  // Hide all provider-specific sections
  document.getElementById('reasoning-openai')?.classList.add('hidden');
  document.getElementById('reasoning-anthropic')?.classList.add('hidden');
  document.getElementById('reasoning-google')?.classList.add('hidden');

  if (provider) {
    document.getElementById(`reasoning-${provider}`)?.classList.remove('hidden');
  }

  validateModelReasoning();
}

function validateModelReasoning() {
  const incompatibleWarning = document.getElementById('reasoning-incompatible');
  incompatibleWarning?.classList.add('hidden');

  // Always enable the reasoning checkbox
  const reasoningCheckbox = document.getElementById('reasoning-enabled') as HTMLInputElement;
  if (reasoningCheckbox) {
    reasoningCheckbox.disabled = false;
  }
}

function populateReasoningConfig(agent: AgentConfig) {
  const reasoning = agent.reasoning;

  // Set enabled state
  (document.getElementById('reasoning-enabled') as HTMLInputElement).checked =
    reasoning?.enabled || false;

  // Show/hide settings based on enabled state
  if (reasoning?.enabled) {
    document.getElementById('reasoning-settings')?.classList.remove('hidden');
  } else {
    document.getElementById('reasoning-settings')?.classList.add('hidden');
  }

  // Populate provider-specific settings
  if (reasoning?.openai) {
    (document.getElementById('reasoning-effort') as HTMLSelectElement).value =
      reasoning.openai.reasoningEffort || 'medium';
    (document.getElementById('reasoning-summary') as HTMLSelectElement).value =
      reasoning.openai.reasoningSummary || 'auto';
  }

  if (reasoning?.anthropic) {
    (document.getElementById('thinking-budget') as HTMLInputElement).value = (
      reasoning.anthropic.thinkingBudgetTokens || 12000
    ).toString();
  }

  if (reasoning?.google) {
    (document.getElementById('thinking-budget-google') as HTMLInputElement).value = (
      reasoning.google.thinkingBudget ?? 8192
    ).toString();
    (document.getElementById('include-thoughts') as HTMLInputElement).checked =
      reasoning.google.includeThoughts ?? true;
  }

  // UI settings
  (document.getElementById('reasoning-auto-expand') as HTMLInputElement).checked =
    reasoning?.autoExpand ?? true;
}

function clearReasoningConfig() {
  (document.getElementById('reasoning-enabled') as HTMLInputElement).checked = false;
  document.getElementById('reasoning-settings')?.classList.add('hidden');

  // Reset to defaults
  (document.getElementById('reasoning-effort') as HTMLSelectElement).value = 'medium';
  (document.getElementById('reasoning-summary') as HTMLSelectElement).value = 'auto';
  (document.getElementById('thinking-budget') as HTMLInputElement).value = '12000';
  (document.getElementById('thinking-budget-google') as HTMLInputElement).value = '8192';
  (document.getElementById('include-thoughts') as HTMLInputElement).checked = true;
  (document.getElementById('reasoning-auto-expand') as HTMLInputElement).checked = true;
}

function collectReasoningConfig(): ReasoningConfig | undefined {
  const enabled = (document.getElementById('reasoning-enabled') as HTMLInputElement)?.checked;

  if (!enabled) {
    return undefined;
  }

  const provider = (document.getElementById('agent-provider') as HTMLSelectElement)?.value;
  const config: ReasoningConfig = {
    enabled: true,
    autoExpand: (document.getElementById('reasoning-auto-expand') as HTMLInputElement)?.checked,
  };

  // Collect provider-specific settings
  switch (provider) {
    case 'openai':
      config.openai = {
        reasoningEffort: (document.getElementById('reasoning-effort') as HTMLSelectElement)
          ?.value as 'minimal' | 'low' | 'medium' | 'high',
        reasoningSummary: (document.getElementById('reasoning-summary') as HTMLSelectElement)
          ?.value as 'auto' | 'detailed' | undefined,
      };
      break;

    case 'anthropic':
      config.anthropic = {
        thinkingBudgetTokens: parseInt(
          (document.getElementById('thinking-budget') as HTMLInputElement)?.value || '12000'
        ),
      };
      break;

    case 'google':
      config.google = {
        thinkingBudget: parseInt(
          (document.getElementById('thinking-budget-google') as HTMLInputElement)?.value || '8192'
        ),
        includeThoughts: (document.getElementById('include-thoughts') as HTMLInputElement)?.checked,
      };
      break;
  }

  return config;
}

export {};
