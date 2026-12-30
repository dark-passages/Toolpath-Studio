import type {
  GeneratedGCodeResult,
  MachineProfile,
  ParsedSvgPath,
  ToolBit,
  ToolpathSettings,
} from '../types/cnc';
import type { ProcessedImageLayer } from '../utils/imageDither';
import { generateGCodeAndToolpath } from '../utils/gcodeGenerator';

export type SerializableImageLayer = Pick<
  ProcessedImageLayer,
  'layer' | 'widthMm' | 'heightMm' | 'runs' | 'heightField'
>;

export interface ToolpathWorkerRequest {
  id: number;
  paths: ParsedSvgPath[];
  settings: ToolpathSettings;
  tool: ToolBit;
  machine: MachineProfile;
  imageLayer: SerializableImageLayer | null;
}

export interface ToolpathWorkerResponse {
  id: number;
  result?: GeneratedGCodeResult;
  error?: string;
}

self.onmessage = (event: MessageEvent<ToolpathWorkerRequest>) => {
  const { id, paths, settings, tool, machine, imageLayer } = event.data;
  try {
    const result = generateGCodeAndToolpath({
      paths,
      settings,
      tool,
      machine,
      imageLayer,
    });
    const response: ToolpathWorkerResponse = { id, result };
    self.postMessage(response);
  } catch (err) {
    const response: ToolpathWorkerResponse = {
      id,
      error: err instanceof Error ? err.message : 'Toolpath generation failed',
    };
    self.postMessage(response);
  }
};
