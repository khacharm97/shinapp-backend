import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ClientProxy } from '@nestjs/microservices';
import { ApiExcludeController } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { R2StorageService } from '../../r2-storage.service';

const MAX_IMAGES = 3;
const MAX_IMAGE_SIZE = 10 * 1024 * 1024; // 10 MB

const imagesInterceptor = FilesInterceptor('images', MAX_IMAGES, {
  limits: { fileSize: MAX_IMAGE_SIZE },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      return cb(new BadRequestException('Only image files are allowed'), false);
    }
    cb(null, true);
  },
});

@ApiExcludeController()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@Controller('admin/techniques')
export class AdminTechniquesController {
  constructor(
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    private readonly r2StorageService: R2StorageService,
  ) {}

  @Get()
  getTechniques() {
    return this.send('admin.get_techniques', {});
  }

  @Post()
  @UseInterceptors(imagesInterceptor)
  async createTechnique(
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Body() body: any,
  ) {
    const imageUrls = await this.upload(files);
    const { existingImages, ...rest } = body;
    try {
      return await this.send('admin.create_technique', { ...rest, imageUrls });
    } catch (e) {
      // Rejected (e.g. invalid price), so don't leave the photos in storage.
      await this.r2StorageService.deleteFiles(imageUrls);
      throw e;
    }
  }

  @Put(':id')
  @UseInterceptors(imagesInterceptor)
  async updateTechnique(
    @Param('id') id: string,
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Body() body: any,
  ) {
    // existingImages is a form-only field: the images the admin kept.
    const { existingImages: rawExisting, ...rest } = body;
    const existingImages: string[] = rawExisting
      ? Array.isArray(rawExisting) ? rawExisting : [rawExisting]
      : [];

    const newImageUrls = await this.upload(files);
    let result: any;
    try {
      result = await this.send('admin.update_technique', {
        id,
        payload: { ...rest, imageUrls: [...existingImages, ...newImageUrls] },
      });
    } catch (e) {
      await this.r2StorageService.deleteFiles(newImageUrls);
      throw e;
    }

    if (result?.removedImages?.length) {
      await this.r2StorageService.deleteFiles(result.removedImages);
    }
    delete result.removedImages;
    return result;
  }

  @Delete(':id')
  async deleteTechnique(@Param('id') id: string) {
    const result = await this.send('admin.delete_technique', { id });
    if (result?.removedImages?.length) {
      await this.r2StorageService.deleteFiles(result.removedImages);
    }
    delete result.removedImages;
    return result;
  }

  private upload(files?: Array<Express.Multer.File>) {
    if (!files?.length) return Promise.resolve([] as string[]);
    return Promise.all(
      files.map((file) => this.r2StorageService.uploadFile(file, 'techniques')),
    );
  }

  private async send(cmd: string, payload: any) {
    const result = await firstValueFrom(this.adminClient.send({ cmd }, payload));
    if (result && result.error) throw new BadRequestException(result.error);
    return result;
  }
}
