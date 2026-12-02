import { Request, Response, NextFunction } from 'express';
import { supabase } from '../config/supabase';
import { BadRequestError, NotFoundError, ForbiddenError } from '../utils/errors';
import { convertQuantity } from '../utils/conversion';
import { logAudit } from '../services/audit.service';

export const createStockMovement = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { itemId, batchId, type, quantity, unitId, reasonId, price, receiptNumber, date } = req.body;

    if (!itemId || !type || !quantity || !unitId || !reasonId) {
      throw new BadRequestError('Item, type, quantity, unit, and reason are required.');
    }

    const userId = req.user?.id || '';
    const userRole = req.user?.role.name || '';

    // 1. Fetch item profile to verify units
    const { data: item, error: itemErr } = await supabase
      .from('inventory_items')
      .select('*')
      .eq('id', itemId)
      .single();

    if (itemErr || !item) {
      throw new NotFoundError('Inventory item not found');
    }

    // 2. Check if batch tracking is required for this item (only if type is not STOCK_IN)
    if (type !== 'STOCK_IN' && item.is_batch_tracked && !batchId) {
      throw new BadRequestError('Batch ID is required for batch-tracked items.');
    }

    // 3. Convert quantity to base unit
    const qtyBase = await convertQuantity(Number(quantity), unitId, item.base_unit_id, itemId);
    const customPrice = price !== undefined && price !== '' ? Number(price) : Number(item.cost_price);
    const costPriceBase = customPrice / Number(item.purchase_to_base_factor);

    // 4. Create new batch for STOCK_IN
    let finalBatchId = batchId;
    if (type === 'STOCK_IN') {
      const batchNumber = `MAN-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const { data: newBatch, error: batchErr } = await supabase
        .from('batches')
        .insert({
          batch_number: batchNumber,
          item_id: itemId,
          supplier_id: item.supplier_id || null,
          received_date: date ? new Date(date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
          current_qty: 0, // Starts at 0, process_stock_movement_transaction RPC will add qtyBase
          available_qty: 0,
          status: 'ACTIVE'
        })
        .select('id')
        .single();
      
      if (batchErr || !newBatch) {
        throw new BadRequestError(batchErr?.message || 'Failed to create batch for manual Stock In.');
      }
      finalBatchId = newBatch.id;
    }

    // 5. Read system settings for approvals
    const { data: settings } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', 'REQUIRE_ADJUSTMENT_APPROVAL')
      .single();

    const requireApprovalSetting = settings?.value === 'true';

    // Approvals are required if the setting is true AND the user is a Store Keeper
    let status = 'APPROVED';
    if (type === 'ADJUSTMENT' && requireApprovalSetting && userRole === 'STORE_KEEPER') {
      status = 'PENDING';
    }

    // 6. Call PostgreSQL stored function to insert movement and update stock
    let { data: movementId, error: dbError } = await supabase.rpc(
      'process_stock_movement_transaction',
      {
        p_item_id: itemId,
        p_batch_id: finalBatchId || null,
        p_type: type,
        p_qty_base: qtyBase,
        p_cost_base: costPriceBase,
        p_reason_id: reasonId,
        p_created_by: userId,
        p_status: status,
        p_reference_id: null,
        p_reference_type: receiptNumber || 'MANUAL'
      }
    );

    // Auto-heal logic if sequence count causes duplicate key on movement_number
    if (dbError && (dbError.message.includes('stock_movements_movement_number_key') || dbError.code === '23505')) {
      console.log('Duplicate movement number detected. Attempting sequence auto-fix...');
      await supabase.from('stock_movements').insert({
        movement_number: `DUMMY-${Date.now()}`,
        item_id: itemId,
        type: 'ADJUSTMENT',
        quantity: 0,
        cost_price: 0,
        reason_id: reasonId,
        created_by: userId,
        status: 'APPROVED'
      });
      
      const retryResult = await supabase.rpc(
        'process_stock_movement_transaction',
        {
          p_item_id: itemId,
          p_batch_id: finalBatchId || null,
          p_type: type,
          p_qty_base: qtyBase,
          p_cost_base: costPriceBase,
          p_reason_id: reasonId,
          p_created_by: userId,
          p_status: status,
          p_reference_id: null,
          p_reference_type: receiptNumber || 'MANUAL'
        }
      );
      
      if (!retryResult.error && retryResult.data) {
        movementId = retryResult.data;
        dbError = null;
        console.log('Stock movement sequence auto-fix successful!');
      }
    }

    if (dbError) {
      console.error('[STOCK MOVEMENT ERROR]:', dbError);
      throw new BadRequestError(dbError.message || 'Failed to process stock movement');
    }

    if (date && movementId) {
      try {
        // Store as noon UTC on the selected date so local timezones (e.g. IST +5:30)
        // never shift the displayed date to the previous/next day.
        const isoDate = `${date}T12:00:00.000Z`;
        await supabase.from('stock_movements').update({ created_at: isoDate }).eq('id', movementId);
      } catch (e) {
        console.error('[STOCK MOVEMENT DATE UPDATE ERROR]:', e);
      }
    }

    // Update the global item cost_price if a new price is provided during STOCK_IN
    if (type === 'STOCK_IN' && price !== undefined && price !== '') {
      await supabase
        .from('inventory_items')
        .update({ cost_price: Number(price) })
        .eq('id', itemId);
    }

    // If reason is "Returned to Supplier", reverse supplier outstanding balance and record Return Credit
    const { data: reasonData } = await supabase
      .from('movement_reasons')
      .select('name')
      .eq('id', reasonId)
      .single();

    if (type === 'STOCK_OUT' && reasonData?.name === 'Returned to Supplier') {
      let supId: string | null = null;
      let poId: string | null = null;
      let unitPrice = costPriceBase;

      if (finalBatchId) {
        const { data: bData } = await supabase
          .from('batches')
          .select(`
            batch_number,
            supplier_id,
            stock_movements ( type, cost_price ),
            grn_items (
              cost_price,
              grns (
                id,
                po_id,
                supplier_id
              )
            )
          `)
          .eq('id', finalBatchId)
          .single();

        if (bData) {
          supId = bData.supplier_id || (bData.grn_items as any)?.[0]?.grns?.supplier_id || null;
          poId = (bData.grn_items as any)?.[0]?.grns?.po_id || null;
          const gCost = Number((bData.grn_items as any)?.[0]?.cost_price);
          const sCost = Number((bData.stock_movements as any)?.find((m: any) => m.type === 'STOCK_IN' && Number(m.cost_price) > 0)?.cost_price);
          if (gCost > 0) unitPrice = gCost;
          else if (sCost > 0) unitPrice = sCost;
        }
      }

      if (!supId) {
        supId = item.supplier_id || null;
      }

      const returnAmount = Math.round((Number(qtyBase) * Number(unitPrice)) * 100) / 100;

      if (supId && returnAmount > 0) {
        // 1. Fetch current supplier outstanding balance
        const { data: supRow } = await supabase
          .from('suppliers')
          .select('outstanding_balance, name')
          .eq('id', supId)
          .single();

        if (supRow) {
          const newBal = Math.round(((Number(supRow.outstanding_balance) || 0) - returnAmount) * 100) / 100;
          await supabase
            .from('suppliers')
            .update({ outstanding_balance: newBal })
            .eq('id', supId);
        }

        // 2. Insert record into supplier_payments so it appears in Supplier History
        const returnDateStr = date ? new Date(date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];
        await supabase
          .from('supplier_payments')
          .insert({
            supplier_id: supId,
            po_id: poId,
            amount: returnAmount,
            payment_method: 'Return Credit',
            payment_date: returnDateStr,
            notes: `Stock Return: ${item.name} (${quantity} returned to supplier)`,
            paid_by: userId || null
          });
      }
    }

    // 6. Log Audit Trail
    await logAudit(
      userId,
      `STOCK_${type}_${status}`,
      'stock_movements',
      movementId,
      null,
      { itemId, batchId, type, quantity, unitId, reasonId, qtyBase, status },
      req.ip
    );

    // 7. Create Notification
    if (status === 'PENDING') {
      await supabase.from('notifications').insert({
        title: 'Adjustment Pending Approval',
        message: `A manual stock adjustment for item ${item.name} is waiting for manager approval.`,
        type: 'PENDING_APPROVAL',
        is_read: false
      });
    }

    res.status(201).json({
      status: 'success',
      data: {
        movementId,
        status,
        message: status === 'PENDING' 
          ? 'Stock adjustment submitted for approval' 
          : 'Stock movement logged successfully'
      }
    });
  } catch (error) {
    next(error);
  }
};

export const getPendingMovements = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { data: movements, error } = await supabase
      .from('stock_movements')
      .select(`
        id,
        movement_number,
        type,
        quantity,
        status,
        created_at,
        inventory_items (
          id,
          name,
          sku,
          base_unit:units!inventory_items_base_unit_id_fkey ( abbreviation )
        ),
        batches (
          id,
          batch_number
        ),
        movement_reasons (
          id,
          name
        ),
        profiles!stock_movements_created_by_fkey (
          id,
          username
        )
      `)
      .eq('status', 'PENDING');

    if (error) {
      throw new BadRequestError(error.message || 'Failed to fetch pending adjustments');
    }

    res.status(200).json({
      status: 'success',
      data: { movements }
    });
  } catch (error) {
    next(error);
  }
};

export const approveStockMovement = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id } = req.params;
    const { approve } = req.body; // true = APPROVED, false = REJECTED

    if (approve === undefined) {
      throw new BadRequestError('approve parameter (true/false) is required');
    }

    const userId = req.user?.id || '';
    const permissions = req.user?.role.role_permissions.map((rp: any) => rp.permissions?.code) || [];

    if (!permissions.includes('stock:approve')) {
      throw new ForbiddenError('You do not have permission to approve stock adjustments');
    }

    // 1. Fetch pending movement details
    const { data: movement, error: fetchErr } = await supabase
      .from('stock_movements')
      .select('*')
      .eq('id', id)
      .single();

    if (fetchErr || !movement) {
      throw new NotFoundError('Stock movement record not found');
    }

    if (movement.status !== 'PENDING') {
      throw new BadRequestError(`Cannot approve/reject a stock movement that is already ${movement.status}`);
    }

    const targetStatus = approve ? 'APPROVED' : 'REJECTED';

    // 2. Perform database update
    // If approved, we must update the batch balance (similar to process_stock_movement_transaction logic)
    if (approve && movement.batch_id) {
      // Load current batch stock
      const { data: batch, error: batchErr } = await supabase
        .from('batches')
        .select('current_qty, available_qty')
        .eq('id', movement.batch_id)
        .single();

      if (batchErr || !batch) {
        throw new NotFoundError('Selected batch not found');
      }

      if (movement.type === 'STOCK_OUT' || movement.type === 'ADJUSTMENT') {
        if (Number(batch.available_qty) < Number(movement.quantity)) {
          throw new BadRequestError('Insufficient stock in selected batch to finalize adjustment.');
        }

        // Subtract stock (clamped at 0 for floating-point safety)
        await supabase
          .from('batches')
          .update({
            current_qty: Math.max(0, Number(batch.current_qty) - Number(movement.quantity)),
            available_qty: Math.max(0, Number(batch.available_qty) - Number(movement.quantity))
          })
          .eq('id', movement.batch_id);
      } else if (movement.type === 'STOCK_IN') {
        // Add stock
        await supabase
          .from('batches')
          .update({
            current_qty: Number(batch.current_qty) + Number(movement.quantity),
            available_qty: Number(batch.available_qty) + Number(movement.quantity)
          })
          .eq('id', movement.batch_id);
      }

      // Deactivate batch if it drops below zero
      const { data: updatedBatch } = await supabase
        .from('batches')
        .select('current_qty')
        .eq('id', movement.batch_id)
        .single();

      if (updatedBatch && Number(updatedBatch.current_qty) <= 0) {
        await supabase
          .from('batches')
          .update({ status: 'OUT_OF_STOCK' })
          .eq('id', movement.batch_id);
      }
    }

    // 3. Update stock movement status
    const { data: updatedMovement, error: updateErr } = await supabase
      .from('stock_movements')
      .update({
        status: targetStatus,
        approved_by: userId,
        approved_at: new Date().toISOString()
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr || !updatedMovement) {
      throw new BadRequestError('Failed to update stock movement');
    }

    // 4. Log Audit Trail
    await logAudit(
      userId,
      `STOCK_ADJUSTMENT_${targetStatus}`,
      'stock_movements',
      id,
      { status: movement.status },
      { status: updatedMovement.status, approved_by: updatedMovement.approved_by, approved_at: updatedMovement.approved_at },
      req.ip
    );

    res.status(200).json({
      status: 'success',
      data: {
        movement: updatedMovement,
        message: `Stock adjustment has been ${targetStatus.toLowerCase()}`
      }
    });
  } catch (error) {
    next(error);
  }
};
