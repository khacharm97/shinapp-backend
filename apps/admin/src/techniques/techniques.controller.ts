import { Controller } from '@nestjs/common';
import { MessagePattern } from '@nestjs/microservices';
import { TechniquesService } from './techniques.service';

@Controller()
export class TechniquesController {
  constructor(private readonly techniquesService: TechniquesService) {}

  @MessagePattern({ cmd: 'admin.get_techniques' })
  async getTechniques() {
    try {
      return await this.techniquesService.getTechniques();
    } catch (e) {
      return { error: e.message || 'Failed to fetch techniques' };
    }
  }

  @MessagePattern({ cmd: 'admin.create_technique' })
  async createTechnique(data: any) {
    try {
      return await this.techniquesService.createTechnique(data);
    } catch (e) {
      return { error: e.message || 'Failed to create technique' };
    }
  }

  @MessagePattern({ cmd: 'admin.update_technique' })
  async updateTechnique(data: { id: string; payload: any }) {
    try {
      return await this.techniquesService.updateTechnique(data.id, data.payload);
    } catch (e) {
      return { error: e.message || 'Failed to update technique' };
    }
  }

  @MessagePattern({ cmd: 'admin.delete_technique' })
  async deleteTechnique(data: { id: string }) {
    try {
      return await this.techniquesService.deleteTechnique(data.id);
    } catch (e) {
      return { error: e.message || 'Failed to delete technique' };
    }
  }
}
