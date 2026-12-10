import type { Workflow } from '@/types/server'

// Display names for workflows. Acronyms stay uppercase; everything else is
// title-cased. Use this everywhere a workflow is shown — never CSS `capitalize`,
// which turns "crm" into "Crm".
const WORKFLOW_LABELS: Partial<Record<Workflow, string>> = {
  crm: 'CRM',
}

export function workflowLabel(workflow: string): string {
  return WORKFLOW_LABELS[workflow as Workflow] ?? workflow.charAt(0).toUpperCase() + workflow.slice(1)
}
