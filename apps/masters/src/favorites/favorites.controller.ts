import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { FavoritesService } from './favorites.service';

@Controller()
export class FavoritesController {
  constructor(private readonly favoritesService: FavoritesService) {}

  @MessagePattern({ cmd: 'favorites.get_ids' })
  getFavoriteIds(@Payload() data: { userId: string }) {
    return this.favoritesService.getFavoriteIds(data.userId);
  }

  @MessagePattern({ cmd: 'favorites.get_all' })
  getFavorites(@Payload() data: { userId: string }) {
    return this.favoritesService.getFavorites(data.userId);
  }

  @MessagePattern({ cmd: 'favorites.add_master' })
  addMaster(@Payload() data: { userId: string; masterId: string }) {
    return this.favoritesService.addMaster(data.userId, data.masterId);
  }

  @MessagePattern({ cmd: 'favorites.remove_master' })
  removeMaster(@Payload() data: { userId: string; masterId: string }) {
    return this.favoritesService.removeMaster(data.userId, data.masterId);
  }

  @MessagePattern({ cmd: 'favorites.add_technique' })
  addTechnique(@Payload() data: { userId: string; techniqueId: string }) {
    return this.favoritesService.addTechnique(data.userId, data.techniqueId);
  }

  @MessagePattern({ cmd: 'favorites.remove_technique' })
  removeTechnique(@Payload() data: { userId: string; techniqueId: string }) {
    return this.favoritesService.removeTechnique(data.userId, data.techniqueId);
  }
}
