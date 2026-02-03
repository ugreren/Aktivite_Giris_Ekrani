sap.ui.define([
    "sap/ui/core/UIComponent",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/odata/v2/ODataModel"
], function (UIComponent, JSONModel, ODataModel) {
    "use strict";

    return UIComponent.extend("tr.com.arge.aktivite.Component", {
        metadata: {
            manifest: "json"
        },

        init: function () {
            // Parent init
            UIComponent.prototype.init.apply(this, arguments);

            // Routing başlat
            this.getRouter().initialize();

            // --- 📊 Local Model içeriği
            var oData = {
                projects: [
                    { code: "1", name: "A projesi", display: "1. A projesi" },
                    { code: "2", name: "B projesi", display: "2. B projesi" },
                    { code: "2.1", name: "B projesinin bir dalı", display: "2.1 B projesinin bir dalı" }
                ],
                projectTree: [], // OData'dan doldurulacak
                activities: [], // Başlangıçta KESİNLİKLE boş olmalı
                tickets: [
                    { id: "9693", title: "Raf ömrü sorunu" },
                    { id: "9694", title: "Yeni kampanya entegrasyonu" },
                    { id: "9695", title: "Performans iyileştirmesi" }
                ],
                users: [], // OData’dan doldurulacak
                form: {
                    project: "",
                    projectCode: "",
                    ticket: "",
                    description: "",
                    date: null, // Başlangıçta tarih alanı boş olsun
                    startTime: null,
                    endTime: null,
                    hours: "0.00"
                }
            };

            // --- 📍 Local JSON Model
            var oLocalModel = new JSONModel(oData);
            this.setModel(oLocalModel, "local");

            // --- 🌐 OData Model (Backend SAP Servis) manifest.json dosyasında tanımlandığı için buradan alınır.
            var oODataModel = this.getModel();

            // --- 💡 Uygulama verilerini OData'dan çek
            var that = this;
            oODataModel.read("/ZACT_PERSONEL", {
                success: function (oResponse) {
                    that.getModel("local").setProperty("/users", oResponse.results);
                }
            });

            // Proje Ağacını Çek ve Oluştur
            oODataModel.read("/ZACT_PROJECT_1", {
                success: function (oResponse) {
                    var aFlatData = oResponse.results;
                    var aProjectTree = [];
                    var oProjectMap = {};

                    // 1. Adım: Tüm kök projeleri (project_name'i boş olanlar) işle
                    aFlatData.forEach(function(item) {
                        if (!item.project_name) { // Kök proje
                            var oNode = {
                                display: item.project,
                                code: item.project, // Teknik alan olarak da proje adını ekleyelim
                                children: []
                            };
                            oProjectMap[item.project] = oNode;
                            aProjectTree.push(oNode);
                        }
                    });

                    // 2. Adım: Tüm alt görevleri (project_name'i dolu olanlar) işle
                    aFlatData.forEach(function(item) {
                        if (item.project_name) { // Alt görev
                            var oParentNode = oProjectMap[item.project];
                            if (oParentNode) {
                                oParentNode.children.push({
                                    display: item.project_name,
                                    code: item.project_name // Teknik alan olarak da alt görev adını ekleyelim
                                });
                            }
                        }
                    });

                    that.getModel("local").setProperty("/projectTree", aProjectTree);
                }
            });
        }
    });
});
