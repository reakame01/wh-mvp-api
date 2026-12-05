import { ArgumentsHost, HttpStatus } from '@nestjs/common';
import {
  CategoryHasActiveProductsError,
  CustomerCodeTakenError,
  CustomerNotFoundError,
  LocationHasStockError,
  MasterDataError,
  ProductHasOpenPurchaseOrdersError,
  ProductHasStockError,
  ProductNotFoundError,
  ProductSkuTakenError,
  WarehouseNotFoundError,
} from '../../../domain/master-data/master-data.errors';
import { MasterDataExceptionFilter } from './master-data-exception.filter';

describe('MasterDataExceptionFilter', () => {
  const filter = new MasterDataExceptionFilter();

  function hostWithResponse() {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
      }),
    } as unknown as ArgumentsHost;
    return { host, status, json };
  }

  it('maps known codes to HTTP status', () => {
    const { host, status, json } = hostWithResponse();
    filter.catch(new WarehouseNotFoundError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'WAREHOUSE_NOT_FOUND' }),
    );

    filter.catch(new ProductSkuTakenError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);

    filter.catch(new CategoryHasActiveProductsError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
  });

  it('maps customer not found to 404 and a taken code to 409', () => {
    const { host, status, json } = hostWithResponse();
    filter.catch(new CustomerNotFoundError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'CUSTOMER_NOT_FOUND' }),
    );

    filter.catch(new CustomerCodeTakenError(), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'CUSTOMER_CODE_TAKEN' }),
    );
  });

  it('maps deactivation guard conflicts to 409 with details', () => {
    const stock = {
      onHand: '5.0000',
      reserved: '2.0000',
      inTransit: '0.0000',
    };
    const { host, status, json } = hostWithResponse();
    filter.catch(new ProductHasStockError(stock), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith({
      code: 'PRODUCT_HAS_STOCK',
      message: 'Product still has stock on hand, reserved, or in transit',
      details: stock,
    });

    filter.catch(new LocationHasStockError(stock), host);
    expect(json).toHaveBeenCalledWith({
      code: 'LOCATION_HAS_STOCK',
      message:
        'Location still has stock on hand, reserved, or in transit to it',
      details: stock,
    });

    const openOrders = { count: 1, purchaseOrderIds: ['po-1'] };
    filter.catch(new ProductHasOpenPurchaseOrdersError(openOrders), host);
    expect(json).toHaveBeenCalledWith({
      code: 'PRODUCT_HAS_OPEN_PURCHASE_ORDERS',
      message: 'Product is still expected on open purchase orders',
      details: openOrders,
    });
  });

  it('omits details for master-data errors that have none', () => {
    const { host, json } = hostWithResponse();
    filter.catch(new ProductNotFoundError(), host);
    expect(json).toHaveBeenCalledWith({
      code: 'PRODUCT_NOT_FOUND',
      message: 'Product not found',
    });
  });

  it('falls back to 500 for unknown master-data codes', () => {
    const { host, status } = hostWithResponse();
    filter.catch(new MasterDataError('WEIRD', 'weird'), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
  });
});
