import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';

@ApiTags('favorites')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('auth/favorites')
export class FavoritesController {
  constructor(
    @Inject('MASTERS_SERVICE') private readonly mastersService: ClientProxy,
  ) {}

  @Get()
  @ApiOperation({ summary: "Get the current user's saved masters and techniques" })
  getFavorites(@Request() req) {
    return this.send('favorites.get_all', { userId: req.user.id });
  }

  @Get('ids')
  @ApiOperation({ summary: 'Get ids of saved masters and techniques' })
  getFavoriteIds(@Request() req) {
    return this.send('favorites.get_ids', { userId: req.user.id });
  }

  @Post('masters/:id')
  @ApiOperation({ summary: 'Save a master to favorites' })
  addMaster(@Request() req, @Param('id') masterId: string) {
    return this.send('favorites.add_master', { userId: req.user.id, masterId });
  }

  @Delete('masters/:id')
  @ApiOperation({ summary: 'Remove a master from favorites' })
  removeMaster(@Request() req, @Param('id') masterId: string) {
    return this.send('favorites.remove_master', { userId: req.user.id, masterId });
  }

  @Post('techniques/:id')
  @ApiOperation({ summary: 'Save a technique to favorites' })
  addTechnique(@Request() req, @Param('id') techniqueId: string) {
    return this.send('favorites.add_technique', { userId: req.user.id, techniqueId });
  }

  @Delete('techniques/:id')
  @ApiOperation({ summary: 'Remove a technique from favorites' })
  removeTechnique(@Request() req, @Param('id') techniqueId: string) {
    return this.send('favorites.remove_technique', { userId: req.user.id, techniqueId });
  }

  private async send(cmd: string, payload: any) {
    const result = await firstValueFrom(this.mastersService.send({ cmd }, payload));
    if (result && result.error) throw new BadRequestException(result.error);
    return result;
  }
}
