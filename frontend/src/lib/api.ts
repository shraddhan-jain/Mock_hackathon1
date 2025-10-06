/**
 * API Service for Fake News Detector Frontend
 * Handles all backend communication
 */

import type { AnalysisResult, ArticleInput } from '@/types/analysis';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

// ============================================================================
// API FUNCTIONS
// ============================================================================

/**
 * Analyze a single article (text, URL, or image)
 */
export async function analyzeArticle(input: ArticleInput): Promise<AnalysisResult> {
  const response = await fetch(`${API_BASE_URL}/analyze`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Network error' }));
    throw new Error(error.error || `HTTP ${response.status}`);
  }

  return response.json();
}

/**
 * Health check
 */
export async function checkHealth(): Promise<{ status: string; timestamp: string }> {
  const response = await fetch(`${API_BASE_URL}/health`);
  
  if (!response.ok) {
    throw new Error('Backend is not responding');
  }

  return response.json();
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Get color class based on verdict
 */
export function getVerdictColor(verdictClass: string): string {
  switch (verdictClass) {
    case 'real':
      return 'text-green-500';
    case 'fake':
      return 'text-red-500';
    case 'uncertain':
      return 'text-yellow-500';
    default:
      return 'text-gray-500';
  }
}

/**
 * Get color class based on confidence score
 */
export function getConfidenceColor(score: number): string {
  if (score >= 70) return 'bg-green-500';
  if (score >= 40) return 'bg-yellow-500';
  return 'bg-red-500';
}

/**
 * Get emoji for verdict
 */
export function getVerdictEmoji(verdictClass: string): string {
  switch (verdictClass) {
    case 'real':
      return '✅';
    case 'fake':
      return '❌';
    case 'uncertain':
      return '⚠️';
    default:
      return '❓';
  }
}

/**
 * Format date for display
 */
export function formatDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Get severity color for highlights
 */
export function getSeverityColor(severity: string): string {
  switch (severity) {
    case 'high':
      return 'bg-red-500/20 border-red-500';
    case 'medium':
      return 'bg-yellow-500/20 border-yellow-500';
    case 'low':
      return 'bg-blue-500/20 border-blue-500';
    default:
      return 'bg-gray-500/20 border-gray-500';
  }
}
