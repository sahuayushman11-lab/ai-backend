import { EventEmitter } from 'node:events';
import { v4 as uuidv4 } from 'uuid';
import { AgentEvent, EventStatus } from '../types/domain.js';

export interface EmitEventInput {
  sessionId: string;
  stepNumber: number;
  taskName: string;
  toolName?: string | null;
  status: EventStatus;
  observation: string;
  errorDetails?: string | null;
}

class AgentEventBus extends EventEmitter {
  private history = new Map<string, AgentEvent[]>();

  publish(input: EmitEventInput): AgentEvent {
    const event: AgentEvent = {
      id: uuidv4(),
      session_id: input.sessionId,
      step_number: input.stepNumber,
      task_name: input.taskName,
      tool_name: input.toolName ?? null,
      status: input.status,
      observation: input.observation,
      error_details: input.errorDetails ?? null,
      created_at: new Date().toISOString(),
    };

    const existing = this.history.get(input.sessionId) ?? [];
    existing.push(event);
    this.history.set(input.sessionId, existing);

    this.emit(`session:${input.sessionId}`, event);
    return event;
  }

  getHistory(sessionId: string): AgentEvent[] {
    return this.history.get(sessionId) ?? [];
  }

  clearSession(sessionId: string): void {
    this.history.delete(sessionId);
  }
}

export const sseBus = new AgentEventBus();
