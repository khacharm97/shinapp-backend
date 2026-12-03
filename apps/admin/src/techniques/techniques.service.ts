import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const MAX_IMAGES = 3;

@Injectable()
export class TechniquesService {
  constructor(private prisma: PrismaService) {}

  async getTechniques() {
    const techniques = await this.prisma.technique.findMany({
      include: {
        owner: { select: { id: true, name: true, email: true, phone: true } },
        _count: { select: { orders: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return techniques.map(({ _count, ...t }) => ({
      ...t,
      ordersCount: _count.orders,
    }));
  }

  async createTechnique(data: any) {
    const fields = await this.parseFields(data, true);
    if ('error' in fields) return fields;

    return this.prisma.technique.create({
      data: {
        ...fields,
        imageUrls: (data.imageUrls || []).slice(0, MAX_IMAGES),
      } as any,
    });
  }

  async updateTechnique(id: string, data: any) {
    const existing = await this.prisma.technique.findUnique({ where: { id } });
    if (!existing) return { error: 'Technique not found' };

    const fields = await this.parseFields(data, false);
    if ('error' in fields) return fields;

    let removedImages: string[] = [];
    let imageUrls: string[] | undefined;
    if (data.imageUrls) {
      imageUrls = data.imageUrls.slice(0, MAX_IMAGES);
      removedImages = existing.imageUrls.filter(
        (url) => !imageUrls!.includes(url),
      );
    }

    const updated = await this.prisma.technique.update({
      where: { id },
      data: { ...fields, ...(imageUrls ? { imageUrls } : {}) },
    });
    return { ...updated, removedImages };
  }

  async deleteTechnique(id: string) {
    const existing = await this.prisma.technique.findUnique({ where: { id } });
    if (!existing) return { error: 'Technique not found' };

    // Orders that booked it keep existing (their techniqueId becomes null).
    await this.prisma.technique.delete({ where: { id } });
    return { success: true, removedImages: existing.imageUrls || [] };
  }

  /**
   * Validates form fields. On create every field is required; on update only
   * the ones sent are checked and returned.
   */
  private async parseFields(
    data: any,
    requireAll: boolean,
  ): Promise<Record<string, any> | { error: string }> {
    const out: Record<string, any> = {};

    if (requireAll || data.ownerId !== undefined) {
      if (!data.ownerId) return { error: 'Owner is required' };
      const owner = await this.prisma.user.findFirst({
        where: { id: data.ownerId, isGuest: false },
        select: { id: true },
      });
      if (!owner) return { error: 'Owner not found' };
      out.ownerId = data.ownerId;
    }

    if (requireAll || data.name !== undefined) {
      const name = String(data.name ?? '').trim();
      if (!name) return { error: 'Name is required' };
      out.name = name;
    }

    if (data.description !== undefined) {
      out.description = String(data.description).trim() || null;
    }

    if (requireAll || data.priceType !== undefined) {
      out.priceType = data.priceType === 'FIXED' ? 'FIXED' : 'HOURLY';
    }

    if (requireAll || data.price !== undefined) {
      const price = Number(data.price);
      if (!Number.isFinite(price) || price < 0) {
        return { error: 'Price must be a positive number' };
      }
      out.price = price;
    }

    return out;
  }
}
