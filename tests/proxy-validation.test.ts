/**
 * Tests for proxy URL and API key validation logic
 */

import { describe, it, expect } from 'vitest';

// Simple validation logic matching what's in the options page
function isAgentValid(apiKey: string | undefined, endpoint: string | undefined): boolean {
  // Agent is valid if it has an API key OR a custom endpoint
  return !!(apiKey || endpoint);
}

function isApiKeyRequired(endpoint: string | undefined): boolean {
  // API key is required only when there's no proxy endpoint
  return !endpoint;
}

describe('Proxy URL and API Key Validation Logic', () => {
  describe('isAgentValid', () => {
    it('should return true when API key is provided without proxy', () => {
      expect(isAgentValid('sk-test-key', undefined)).toBe(true);
    });

    it('should return true when proxy URL is provided without API key', () => {
      expect(isAgentValid(undefined, 'http://localhost:8080')).toBe(true);
    });

    it('should return true when both API key and proxy URL are provided', () => {
      expect(isAgentValid('sk-test', 'https://proxy.example.com')).toBe(true);
    });

    it('should return false when neither API key nor proxy URL are provided', () => {
      expect(isAgentValid(undefined, undefined)).toBe(false);
    });

    it('should return false for empty string API key without proxy', () => {
      expect(isAgentValid('', undefined)).toBe(false);
    });

    it('should return false for empty string proxy without API key', () => {
      expect(isAgentValid(undefined, '')).toBe(false);
    });

    it('should return true for empty API key with valid proxy', () => {
      expect(isAgentValid('', 'http://proxy.local')).toBe(true);
    });
  });

  describe('isApiKeyRequired', () => {
    it('should return true when no endpoint is provided', () => {
      expect(isApiKeyRequired(undefined)).toBe(true);
    });

    it('should return true when endpoint is empty string', () => {
      expect(isApiKeyRequired('')).toBe(true);
    });

    it('should return false when endpoint is provided', () => {
      expect(isApiKeyRequired('http://localhost:8080')).toBe(false);
    });

    it('should return false for any non-empty endpoint', () => {
      expect(isApiKeyRequired('https://proxy.example.com')).toBe(false);
      expect(isApiKeyRequired('http://127.0.0.1:3000')).toBe(false);
      expect(isApiKeyRequired('ws://localhost:8080')).toBe(false);
    });
  });

  describe('Validation hint messages', () => {
    function getValidationHint(apiKey: string | undefined, endpoint: string | undefined): string {
      if (endpoint) {
        return '✓ Key optional with proxy URL';
      }
      if (!apiKey) {
        return 'API key required';
      }
      return '✓ Key provided';
    }

    it('should show key optional message when proxy URL exists', () => {
      expect(getValidationHint('', 'http://proxy.local')).toBe('✓ Key optional with proxy URL');
      expect(getValidationHint(undefined, 'http://proxy.local')).toBe(
        '✓ Key optional with proxy URL'
      );
      expect(getValidationHint('sk-test', 'http://proxy.local')).toBe(
        '✓ Key optional with proxy URL'
      );
    });

    it('should show key required when no proxy and no key', () => {
      expect(getValidationHint('', undefined)).toBe('API key required');
      expect(getValidationHint(undefined, undefined)).toBe('API key required');
      expect(getValidationHint('', '')).toBe('API key required');
    });

    it('should show key provided when key exists without proxy', () => {
      expect(getValidationHint('sk-test', undefined)).toBe('✓ Key provided');
      expect(getValidationHint('any-key', '')).toBe('✓ Key provided');
    });
  });
});
